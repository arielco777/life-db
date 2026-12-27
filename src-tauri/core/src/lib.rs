//! Life DB core: encrypted SQLite + device-key storage. Tauri-independent so it can be
//! tested (and reused by mobile builds) without a webview.

pub mod ai;
pub mod backups;
pub mod db;
pub mod envelope;
pub mod error;
pub mod export;
pub mod keystore;
pub mod lock;

use db::Database;
use keystore::{KeyResolution, KeyStore};
use serde::Serialize;
use std::path::Path;

pub use error::{Error, Result};

pub const DB_FILE: &str = "life.db";
pub const KEY_FILE: &str = "device.key";

/// What the frontend learns at startup (`db_status`).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum DbStatus {
    #[serde(rename_all = "camelCase")]
    Open {
        path: String,
        created_now: bool,
        key_fallback: bool,
    },
    /// DB exists but its key is gone (SEC-2; no recovery in V1).
    KeyMissing {
        path: String,
    },
    Error {
        message: String,
    },
    /// The app lock is on: the database stays closed until it is unlocked (LOCK-3).
    Locked {
        kind: lock::LockKind,
    },
}

pub struct Opened {
    pub db: Option<Database>,
    pub key: Option<keystore::DeviceKey>,
    pub status: DbStatus,
}

/// Finds or creates the device key, then opens (or creates) `<data_dir>/life.db`.
pub fn open_app_database(data_dir: &Path, primary: &dyn KeyStore) -> Opened {
    let path = data_dir.join(DB_FILE);
    let path_str = path.display().to_string();
    let fail = |message: String| Opened {
        db: None,
        key: None,
        status: DbStatus::Error { message },
    };

    if let Err(e) = std::fs::create_dir_all(data_dir) {
        return fail(e.to_string());
    }
    // With the lock on, the key exists only inside lock.json (design §5.3).
    if lock::LockFile::exists(data_dir) {
        return match lock::LockFile::read(data_dir) {
            Ok(l) => Opened {
                db: None,
                key: None,
                status: DbStatus::Locked { kind: l.kind },
            },
            Err(e) => fail(format!("The app lock file can't be read: {e}")),
        };
    }
    let fallback = keystore::FileKeyStore {
        path: data_dir.join(KEY_FILE),
    };
    let (key, created_now, key_fallback) =
        match keystore::resolve_key(primary, &fallback, path.exists()) {
            Ok(KeyResolution::Found { key, fallback }) => (key, false, fallback),
            Ok(KeyResolution::Created { key, fallback }) => (key, true, fallback),
            Ok(KeyResolution::Missing) => {
                return Opened {
                    db: None,
                    key: None,
                    status: DbStatus::KeyMissing { path: path_str },
                };
            }
            Ok(KeyResolution::StoreUnavailable(msg)) => {
                return fail(format!("The system key store is unavailable: {msg}"));
            }
            Err(e) => return fail(e.to_string()),
        };
    match Database::open(&path, &key) {
        Ok(db) => Opened {
            db: Some(db),
            key: Some(key),
            status: DbStatus::Open {
                path: path_str,
                created_now,
                key_fallback,
            },
        },
        Err(Error::WrongKey) => Opened {
            db: None,
            key: None,
            status: DbStatus::KeyMissing { path: path_str },
        },
        Err(e) => fail(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use keystore::MemoryKeyStore;

    #[test]
    fn first_launch_then_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let store = MemoryKeyStore::default();
        let first = open_app_database(dir.path(), &store);
        assert!(matches!(
            first.status,
            DbStatus::Open {
                created_now: true,
                key_fallback: false,
                ..
            }
        ));
        first
            .db
            .unwrap()
            .execute("CREATE TABLE x (a)", &[])
            .unwrap();
        let again = open_app_database(dir.path(), &store);
        assert!(matches!(
            again.status,
            DbStatus::Open {
                created_now: false,
                ..
            }
        ));
    }

    #[test]
    fn lost_key_reports_key_missing() {
        let dir = tempfile::tempdir().unwrap();
        let store = MemoryKeyStore::default();
        drop(open_app_database(dir.path(), &store));
        let fresh_store = MemoryKeyStore::default(); // e.g. keyring wiped
        let r = open_app_database(dir.path(), &fresh_store);
        assert!(matches!(r.status, DbStatus::KeyMissing { .. }));
        assert!(r.db.is_none());
    }

    #[test]
    fn with_the_lock_on_startup_waits_for_an_unlock_and_backups_still_restore() {
        let dir = tempfile::tempdir().unwrap();
        let store = MemoryKeyStore::default();
        let first = open_app_database(dir.path(), &store);
        let key = first.key.unwrap();
        let db = first.db.unwrap();
        db.execute("CREATE TABLE schema_migrations (version INTEGER)", &[])
            .unwrap();
        db.execute("INSERT INTO schema_migrations VALUES (3)", &[])
            .unwrap();
        let backup = dir.path().join("before-lock.lifedb");
        db.backup_to(&backup, &key).unwrap();
        drop(db);

        let recovery = lock::new_recovery_key().unwrap();
        let file = keystore::FileKeyStore {
            path: dir.path().join(KEY_FILE),
        };
        lock::enable(
            dir.path(),
            &key,
            lock::LockKind::Pin,
            "482913",
            &recovery,
            crate::envelope::tests_fast(),
            &[&store, &file],
        )
        .unwrap();

        // LOCK-3: nothing is opened, and the frontend learns which field to show.
        let locked = open_app_database(dir.path(), &store);
        assert!(locked.db.is_none() && locked.key.is_none());
        assert_eq!(
            serde_json::to_value(&locked.status).unwrap(),
            serde_json::json!({ "state": "locked", "kind": "pin" })
        );

        // LOCK-8: the key is unchanged, so the backup made before still validates.
        let lock_file = lock::LockFile::read(dir.path()).unwrap();
        let unlocked = lock_file.unlock_with_secret("482913").unwrap().unwrap();
        assert_eq!(*unlocked, key);
        assert_eq!(backups::validate_backup(&backup, &unlocked, 3).unwrap(), 3);
    }

    #[test]
    fn a_crash_while_turning_the_lock_on_or_off_leaves_it_locked_and_openable() {
        // Both copies exist (the key file wasn't deleted yet, or was saved back already):
        // the lock wins at startup, and the key still unlocks it.
        let dir = tempfile::tempdir().unwrap();
        let store = MemoryKeyStore::default();
        let key = open_app_database(dir.path(), &store).key.unwrap();
        let lock_file = lock::LockFile::create(
            &key,
            lock::LockKind::Password,
            "a long password",
            &lock::new_recovery_key().unwrap(),
            crate::envelope::tests_fast(),
        )
        .unwrap();
        lock_file.write(dir.path()).unwrap();
        assert_eq!(store.load().unwrap(), Some(key));

        let r = open_app_database(dir.path(), &store);
        assert!(matches!(
            r.status,
            DbStatus::Locked {
                kind: lock::LockKind::Password
            }
        ));
        let k = lock::LockFile::read(dir.path())
            .unwrap()
            .unlock_with_secret("a long password")
            .unwrap()
            .unwrap();
        assert!(Database::open(dir.path().join(DB_FILE), &k).is_ok());
        lock::remove_stored_keys(&[&store]);
        assert_eq!(store.load().unwrap(), None);
    }

    #[test]
    fn status_serializes_for_the_frontend() {
        let s = DbStatus::Open {
            path: "/p".into(),
            created_now: true,
            key_fallback: false,
        };
        assert_eq!(
            serde_json::to_value(&s).unwrap(),
            serde_json::json!({ "state": "open", "path": "/p", "createdNow": true, "keyFallback": false })
        );
    }
}
