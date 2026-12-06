//! App lock (V1.5 design §5): the device key, encrypted under the user's PIN or password
//! and separately under a recovery key, in `<data>/lock.json`. With the lock on, that file
//! is the only place the key is stored (LOCK-2). The key itself never changes (LOCK-8).

use crate::envelope::{self, DecryptFailed, KdfParams, NONCE_LEN, SALT_LEN};
use crate::error::{Error, Result};
use crate::export::write_atomic;
use crate::keystore::{DeviceKey, KeyStore};
use base64::{Engine as _, engine::general_purpose::STANDARD as B64};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

pub const LOCK_FILE: &str = "lock.json";
pub const ATTEMPTS_FILE: &str = "lock-attempts.json";

const AAD_SECRET: &[u8] = b"life-db lock v1 secret";
const AAD_RECOVERY: &[u8] = b"life-db lock v1 recovery";

pub const MIN_PIN_DIGITS: usize = 6;
pub const MIN_PASSWORD_CHARS: usize = 8;

/// Wrong attempts allowed before each further one has to wait (LOCK-3).
pub const FREE_ATTEMPTS: u32 = 5;
const FIRST_WAIT_MS: u64 = 30_000;
const MAX_WAIT_MS: u64 = 5 * 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LockKind {
    Pin,
    Password,
}

/// The device key encrypted under one input (the secret or the recovery key).
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Wrapped {
    salt: String,
    nonce: String,
    wrapped: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LockFile {
    version: u32,
    pub kind: LockKind,
    kdf: KdfParams,
    secret: Wrapped,
    recovery: Wrapped,
}

fn lock_path(dir: &Path) -> PathBuf {
    dir.join(LOCK_FILE)
}

fn wrap(key: &DeviceKey, input: &str, aad: &[u8], params: KdfParams) -> Result<Wrapped> {
    let salt = envelope::random_bytes::<SALT_LEN>()?;
    let kek = envelope::derive_key(input, &salt, params)?;
    let (nonce, ct) = envelope::seal(&kek, aad, key)?;
    Ok(Wrapped {
        salt: B64.encode(salt),
        nonce: B64.encode(nonce),
        wrapped: B64.encode(ct),
    })
}

fn decode<const N: usize>(s: &str) -> Result<[u8; N]> {
    B64.decode(s)
        .ok()
        .and_then(|v| v.try_into().ok())
        .ok_or_else(|| Error::Invalid("the lock file is damaged".into()))
}

/// `Ok(None)` = wrong input.
fn unwrap(
    w: &Wrapped,
    input: &str,
    aad: &[u8],
    params: KdfParams,
) -> Result<Option<Zeroizing<DeviceKey>>> {
    let salt: [u8; SALT_LEN] = decode(&w.salt)?;
    let nonce: [u8; NONCE_LEN] = decode(&w.nonce)?;
    let ct = B64
        .decode(&w.wrapped)
        .map_err(|_| Error::Invalid("the lock file is damaged".into()))?;
    let kek = envelope::derive_key(input, &salt, params)?;
    match envelope::open(&kek, &nonce, aad, &ct) {
        Ok(plain) => {
            let key: DeviceKey = plain
                .as_slice()
                .try_into()
                .map_err(|_| Error::Invalid("the lock file is damaged".into()))?;
            Ok(Some(Zeroizing::new(key)))
        }
        Err(DecryptFailed) => Ok(None),
    }
}

impl LockFile {
    /// Wraps `key` under the secret and the recovery key (LOCK-1, LOCK-4).
    pub fn create(
        key: &DeviceKey,
        kind: LockKind,
        secret: &str,
        recovery_key: &str,
        params: KdfParams,
    ) -> Result<Self> {
        check_secret(kind, secret)?;
        let recovery = normalize_recovery_key(recovery_key)
            .ok_or_else(|| Error::Invalid("invalid recovery key".into()))?;
        Ok(Self {
            version: 1,
            kind,
            kdf: params,
            secret: wrap(key, secret, AAD_SECRET, params)?,
            recovery: wrap(key, &recovery, AAD_RECOVERY, params)?,
        })
    }

    pub fn unlock_with_secret(&self, secret: &str) -> Result<Option<Zeroizing<DeviceKey>>> {
        unwrap(&self.secret, secret, AAD_SECRET, self.kdf)
    }

    pub fn unlock_with_recovery(&self, recovery_key: &str) -> Result<Option<Zeroizing<DeviceKey>>> {
        match normalize_recovery_key(recovery_key) {
            Some(rk) => unwrap(&self.recovery, &rk, AAD_RECOVERY, self.kdf),
            None => Ok(None),
        }
    }

    /// The same lock with a new secret (LOCK-6). The recovery copy is kept.
    pub fn with_secret(&self, key: &DeviceKey, kind: LockKind, secret: &str) -> Result<Self> {
        check_secret(kind, secret)?;
        Ok(Self {
            kind,
            secret: wrap(key, secret, AAD_SECRET, self.kdf)?,
            ..self.clone()
        })
    }

    /// The same lock with a new recovery key; the old one stops working (LOCK-4).
    pub fn with_recovery(&self, key: &DeviceKey, recovery_key: &str) -> Result<Self> {
        let rk = normalize_recovery_key(recovery_key)
            .ok_or_else(|| Error::Invalid("invalid recovery key".into()))?;
        Ok(Self {
            recovery: wrap(key, &rk, AAD_RECOVERY, self.kdf)?,
            ..self.clone()
        })
    }

    pub fn exists(dir: &Path) -> bool {
        lock_path(dir).exists()
    }

    pub fn read(dir: &Path) -> Result<Self> {
        let text = fs::read_to_string(lock_path(dir))?;
        serde_json::from_str(&text).map_err(|_| Error::Invalid("the lock file is damaged".into()))
    }

    /// Written to a temporary file, synced, then renamed: a crash never leaves half a file.
    pub fn write(&self, dir: &Path) -> Result<()> {
        let text = serde_json::to_vec_pretty(self).map_err(|e| Error::Invalid(e.to_string()))?;
        write_atomic(&lock_path(dir), &text)
    }

    pub fn remove(dir: &Path) -> Result<()> {
        match fs::remove_file(lock_path(dir)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
    }
}

/// LOCK-1: a PIN is 6+ digits and not trivially guessable; a password is 8+ characters.
pub fn check_secret(kind: LockKind, secret: &str) -> Result<()> {
    let bad = |m: &str| Err(Error::Invalid(m.into()));
    match kind {
        LockKind::Pin => {
            let digits: Vec<u8> = secret.bytes().map(|b| b.wrapping_sub(b'0')).collect();
            if digits.len() < MIN_PIN_DIGITS || digits.iter().any(|&d| d > 9) {
                return bad("A PIN must be at least 6 digits.");
            }
            if is_trivial_pin(&digits) {
                return bad("That PIN is too easy to guess. Avoid repeated digits and sequences.");
            }
        }
        LockKind::Password => {
            if secret.chars().count() < MIN_PASSWORD_CHARS {
                return bad("A password must be at least 8 characters.");
            }
        }
    }
    Ok(())
}

/// One repeated digit (`000000`), or a straight run up or down (`123456`, `987654`).
fn is_trivial_pin(digits: &[u8]) -> bool {
    let step = |d: i8| digits.windows(2).all(|w| w[1] as i8 - w[0] as i8 == d);
    step(0) || step(1) || step(-1)
}

// ───────── recovery key (LOCK-4) ─────────

/// Crockford base32: no I, L, O or U, so it reads back without confusion.
const CROCKFORD: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RECOVERY_BYTES: usize = 15; // 120 bits
const RECOVERY_CHARS: usize = RECOVERY_BYTES * 8 / 5; // 24

/// A new random recovery key, as `7KQ2-M9XD-4TPA-WC81-HN3E-ZR6V`.
pub fn new_recovery_key() -> Result<Zeroizing<String>> {
    let bytes = Zeroizing::new(envelope::random_bytes::<RECOVERY_BYTES>()?);
    let mut chars = Zeroizing::new(String::with_capacity(RECOVERY_CHARS + 5));
    let (mut acc, mut bits) = (0u32, 0u32);
    for &b in bytes.iter() {
        acc = (acc << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            if !chars.is_empty() && (chars.len() + 1).is_multiple_of(5) {
                chars.push('-');
            }
            chars.push(CROCKFORD[((acc >> bits) & 31) as usize] as char);
        }
    }
    Ok(chars)
}

/// The 24 characters of a recovery key however it was typed: any case, with or without
/// spaces and dashes, `O` for `0`, `I`/`L` for `1`. None if it can't be one.
pub fn normalize_recovery_key(input: &str) -> Option<Zeroizing<String>> {
    let mut out = Zeroizing::new(String::with_capacity(RECOVERY_CHARS));
    for c in input.chars() {
        let c = match c.to_ascii_uppercase() {
            ' ' | '-' | '\t' => continue,
            'O' => '0',
            'I' | 'L' => '1',
            c if CROCKFORD.contains(&(c as u8)) && c.is_ascii() => c,
            _ => return None,
        };
        out.push(c);
    }
    (out.len() == RECOVERY_CHARS).then_some(out)
}

// ───────── attempt limit (LOCK-3) ─────────

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attempts {
    pub failures: u32,
    /// Unix ms before which no attempt is checked.
    pub retry_after: Option<u64>,
}

impl Attempts {
    pub fn read(dir: &Path) -> Self {
        fs::read_to_string(dir.join(ATTEMPTS_FILE))
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    fn write(&self, dir: &Path) -> Result<()> {
        let text = serde_json::to_vec(self).map_err(|e| Error::Invalid(e.to_string()))?;
        write_atomic(&dir.join(ATTEMPTS_FILE), &text)
    }

    /// How long to wait before the next attempt, in ms (0 = now).
    pub fn wait_ms(&self, now_ms: u64) -> u64 {
        self.retry_after.map_or(0, |t| t.saturating_sub(now_ms))
    }

    /// Records a wrong attempt; returns the wait before the next one.
    pub fn record_failure(dir: &Path, now_ms: u64) -> Result<u64> {
        let mut a = Self::read(dir);
        a.failures += 1;
        let wait = if a.failures >= FREE_ATTEMPTS {
            let doublings = (a.failures - FREE_ATTEMPTS).min(16);
            (FIRST_WAIT_MS << doublings).min(MAX_WAIT_MS)
        } else {
            0
        };
        a.retry_after = (wait > 0).then_some(now_ms + wait);
        a.write(dir)?;
        Ok(wait)
    }

    pub fn reset(dir: &Path) {
        let _ = fs::remove_file(dir.join(ATTEMPTS_FILE));
    }
}

// ───────── checking a secret or recovery key, with the limit ─────────

/// What the user gives to prove it's them: the lock secret or the recovery key.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Proof {
    Secret(Zeroizing<String>),
    RecoveryKey(Zeroizing<String>),
}

/// Result of checking a proof. `Wrong` and `Wait` carry the wait before the next attempt.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Checked {
    Ok,
    #[serde(rename_all = "camelCase")]
    Wrong {
        retry_after_ms: u64,
    },
    #[serde(rename_all = "camelCase")]
    Wait {
        retry_after_ms: u64,
    },
}

/// Checks `proof` against the lock, applying the attempt limit (LOCK-3). On success the
/// failures are reset and the key is returned.
pub fn check_proof(
    dir: &Path,
    lock: &LockFile,
    proof: &Proof,
    now_ms: u64,
) -> Result<(Checked, Option<Zeroizing<DeviceKey>>)> {
    let wait = Attempts::read(dir).wait_ms(now_ms);
    if wait > 0 {
        return Ok((
            Checked::Wait {
                retry_after_ms: wait,
            },
            None,
        ));
    }
    let key = match proof {
        Proof::Secret(s) => lock.unlock_with_secret(s)?,
        Proof::RecoveryKey(k) => lock.unlock_with_recovery(k)?,
    };
    match key {
        Some(key) => {
            Attempts::reset(dir);
            Ok((Checked::Ok, Some(key)))
        }
        None => Ok((
            Checked::Wrong {
                retry_after_ms: Attempts::record_failure(dir, now_ms)?,
            },
            None,
        )),
    }
}

// ───────── turning the lock on and off ─────────

/// LOCK-1, LOCK-2: writes `lock.json`, checks both copies unwrap to `key`, and only then
/// deletes the key from the OS store and the key file. A crash in between leaves both
/// (the lock wins at startup and the leftovers are removed after the next unlock).
pub fn enable(
    dir: &Path,
    key: &DeviceKey,
    kind: LockKind,
    secret: &str,
    recovery_key: &str,
    params: KdfParams,
    stores: &[&dyn KeyStore],
) -> Result<()> {
    let lock = LockFile::create(key, kind, secret, recovery_key, params)?;
    lock.write(dir)?;
    let back = LockFile::read(dir)?;
    let ok = |k: Option<Zeroizing<DeviceKey>>| k.is_some_and(|k| *k == *key);
    if !ok(back.unlock_with_secret(secret)?) || !ok(back.unlock_with_recovery(recovery_key)?) {
        LockFile::remove(dir)?;
        return Err(Error::Invalid(
            "the lock could not be verified, so it wasn't turned on".into(),
        ));
    }
    Attempts::reset(dir);
    remove_stored_keys(stores);
    Ok(())
}

/// Deletes the device key from every store. Failures are logged, not fatal: the lock file
/// already protects the data, and the next unlock tries again.
pub fn remove_stored_keys(stores: &[&dyn KeyStore]) {
    for s in stores {
        if let Err(e) = s.delete() {
            log::warn!("could not remove a stored copy of the device key: {e}");
        }
    }
}

/// LOCK-6: puts the key back in the first store that accepts it (the OS store, else the
/// key file), checks it reads back, and only then deletes `lock.json`. Returns the index
/// of the store used.
pub fn disable(dir: &Path, key: &DeviceKey, stores: &[&dyn KeyStore]) -> Result<usize> {
    let mut used = None;
    for (i, s) in stores.iter().enumerate() {
        if s.save(key).is_ok() && s.load().ok().flatten().is_some_and(|k| k == *key) {
            used = Some(i);
            break;
        }
    }
    let used = used.ok_or_else(|| {
        Error::KeyStore("the key could not be stored, so the lock stays on".into())
    })?;
    LockFile::remove(dir)?;
    Attempts::reset(dir);
    Ok(used)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keystore::{FileKeyStore, KEY_LEN, MemoryKeyStore};

    const FAST: KdfParams = crate::envelope::tests_fast();
    const KEY: DeviceKey = [9u8; KEY_LEN];

    fn rk() -> Zeroizing<String> {
        new_recovery_key().unwrap()
    }

    #[test]
    fn recovery_keys_look_right_and_read_back_however_typed() {
        let k = rk();
        assert_eq!(k.len(), 29);
        assert_eq!(k.matches('-').count(), 5);
        assert!(k.split('-').all(|g| g.len() == 4));
        let typed = k.replace('-', " ").to_lowercase();
        assert_eq!(
            normalize_recovery_key(&typed).unwrap().as_str(),
            k.replace('-', "")
        );
        assert_eq!(
            normalize_recovery_key("o1il-0000-0000-0000-0000-0000")
                .unwrap()
                .as_str(),
            "011100000000000000000000"
        );
        assert!(normalize_recovery_key("too short").is_none());
        assert!(normalize_recovery_key("UUUU-0000-0000-0000-0000-0000").is_none());
        assert_ne!(*rk(), *rk());
    }

    #[test]
    fn pins_and_passwords_follow_the_rules() {
        use LockKind::*;
        assert!(check_secret(Pin, "482913").is_ok());
        assert!(check_secret(Pin, "4829137").is_ok());
        for bad in [
            "12345",
            "123456",
            "654321",
            "000000",
            "12a456",
            "１２３４５６",
        ] {
            assert!(check_secret(Pin, bad).is_err(), "{bad}");
        }
        assert!(check_secret(Password, "eight ch").is_ok());
        assert!(check_secret(Password, "seven c").is_err());
    }

    #[test]
    fn the_key_unlocks_with_the_secret_or_the_recovery_key_only() {
        let recovery = rk();
        let lock = LockFile::create(&KEY, LockKind::Pin, "482913", &recovery, FAST).unwrap();
        assert_eq!(*lock.unlock_with_secret("482913").unwrap().unwrap(), KEY);
        assert!(lock.unlock_with_secret("482914").unwrap().is_none());
        let typed = recovery.to_lowercase().replace('-', " ");
        assert_eq!(*lock.unlock_with_recovery(&typed).unwrap().unwrap(), KEY);
        assert!(lock.unlock_with_recovery(&rk()).unwrap().is_none());
        // The secret doesn't open the recovery copy, nor the other way round.
        assert!(lock.unlock_with_recovery("482913").unwrap().is_none());
        let text = serde_json::to_string(&lock).unwrap();
        assert!(!text.contains(&hex::encode(KEY)));
    }

    #[test]
    fn full_lifecycle_keeps_the_same_key() {
        let dir = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::default();
        os.save(&KEY).unwrap();
        let file = FileKeyStore {
            path: dir.path().join("device.key"),
        };
        file.save(&KEY).unwrap();
        let stores: [&dyn KeyStore; 2] = [&os, &file];

        let recovery = rk();
        enable(
            dir.path(),
            &KEY,
            LockKind::Pin,
            "482913",
            &recovery,
            FAST,
            &stores,
        )
        .unwrap();
        // LOCK-2: the only copy is the lock file.
        assert_eq!(os.load().unwrap(), None);
        assert_eq!(file.load().unwrap(), None);
        assert!(LockFile::exists(dir.path()));

        // Change to a password; the recovery key still works.
        let lock = LockFile::read(dir.path()).unwrap();
        let lock = lock
            .with_secret(&KEY, LockKind::Password, "a long password")
            .unwrap();
        lock.write(dir.path()).unwrap();
        let lock = LockFile::read(dir.path()).unwrap();
        assert_eq!(lock.kind, LockKind::Password);
        assert!(lock.unlock_with_secret("482913").unwrap().is_none());
        assert_eq!(
            *lock.unlock_with_secret("a long password").unwrap().unwrap(),
            KEY
        );
        assert!(lock.unlock_with_recovery(&recovery).unwrap().is_some());

        // A new recovery key replaces the old one.
        let fresh = rk();
        let lock = lock.with_recovery(&KEY, &fresh).unwrap();
        assert!(lock.unlock_with_recovery(&recovery).unwrap().is_none());
        assert!(lock.unlock_with_recovery(&fresh).unwrap().is_some());
        lock.write(dir.path()).unwrap();

        // Turning it off puts the key back in the OS store, as in V1.
        assert_eq!(disable(dir.path(), &KEY, &stores).unwrap(), 0);
        assert_eq!(os.load().unwrap(), Some(KEY));
        assert!(!LockFile::exists(dir.path()));
    }

    #[test]
    fn turning_off_without_a_keychain_uses_the_key_file() {
        let dir = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore {
            unavailable: true,
            ..Default::default()
        };
        let file = FileKeyStore {
            path: dir.path().join("device.key"),
        };
        let stores: [&dyn KeyStore; 2] = [&os, &file];
        enable(
            dir.path(),
            &KEY,
            LockKind::Pin,
            "482913",
            &rk(),
            FAST,
            &stores,
        )
        .unwrap();
        assert_eq!(disable(dir.path(), &KEY, &stores).unwrap(), 1);
        assert_eq!(file.load().unwrap(), Some(KEY));
    }

    #[test]
    fn invalid_secrets_never_turn_the_lock_on() {
        let dir = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::default();
        os.save(&KEY).unwrap();
        let r = enable(
            dir.path(),
            &KEY,
            LockKind::Pin,
            "123456",
            &rk(),
            FAST,
            &[&os],
        );
        assert!(r.is_err());
        assert!(!LockFile::exists(dir.path()));
        assert_eq!(os.load().unwrap(), Some(KEY));
    }

    #[test]
    fn wrong_attempts_wait_longer_and_longer_and_survive_restarts() {
        let dir = tempfile::tempdir().unwrap();
        let lock = LockFile::create(&KEY, LockKind::Pin, "482913", &rk(), FAST).unwrap();
        let wrong = Proof::Secret(Zeroizing::new("000001".into()));
        let right = Proof::Secret(Zeroizing::new("482913".into()));
        let t = 1_000_000u64;
        for _ in 0..4 {
            assert_eq!(
                check_proof(dir.path(), &lock, &wrong, t).unwrap().0,
                Checked::Wrong { retry_after_ms: 0 }
            );
        }
        assert_eq!(
            check_proof(dir.path(), &lock, &wrong, t).unwrap().0,
            Checked::Wrong {
                retry_after_ms: 30_000
            }
        );
        // Even the right secret isn't checked while waiting; the wait is read from disk.
        assert_eq!(
            check_proof(dir.path(), &lock, &right, t + 10_000)
                .unwrap()
                .0,
            Checked::Wait {
                retry_after_ms: 20_000
            }
        );
        let t = t + 30_000;
        assert_eq!(
            check_proof(dir.path(), &lock, &wrong, t).unwrap().0,
            Checked::Wrong {
                retry_after_ms: 60_000
            }
        );
        // Doubling, capped at 5 minutes.
        let mut t = t + 60_000;
        let mut last = 0;
        for _ in 0..6 {
            if let Checked::Wrong { retry_after_ms } =
                check_proof(dir.path(), &lock, &wrong, t).unwrap().0
            {
                last = retry_after_ms;
                t += retry_after_ms;
            }
        }
        assert_eq!(last, 300_000);
        // A right answer resets the count.
        let (ok, key) = check_proof(dir.path(), &lock, &right, t).unwrap();
        assert_eq!((ok, key.map(|k| *k)), (Checked::Ok, Some(KEY)));
        assert_eq!(Attempts::read(dir.path()), Attempts::default());
    }

    #[test]
    fn deriving_with_the_real_cost_is_quick_enough() {
        // NFR-15: under 1 s on a typical laptop. Asserted loosely, for slow CI machines.
        let t0 = std::time::Instant::now();
        envelope::derive_key("482913", &[1u8; SALT_LEN], KdfParams::DEFAULT).unwrap();
        let ms = t0.elapsed().as_millis();
        println!("argon2id with the default cost: {ms} ms");
        assert!(ms < 3000, "{ms} ms");
    }
}
