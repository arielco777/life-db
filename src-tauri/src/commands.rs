//! `db_*` IPC commands (design §3.2). Thin wrappers over life_db_core.

use life_db_core::ai::{
    AiClient, AiHttp, AiRequests, AiResult, AiStatus, ChatMessage, Connection, FoundProgram,
    PullProgress, find_programs,
};
use life_db_core::backups::{self, BACKUPS_DIR};
use life_db_core::db::{Database, Statement};
use life_db_core::envelope::KdfParams;
use life_db_core::export::{self, ExportFile, ReadOutcome};
use life_db_core::keystore::{DeviceKey, FileKeyStore, OsKeyStore};
use life_db_core::lock::{self, Checked, LockFile, LockKind, Proof};
use life_db_core::{DbStatus, Error, KEY_FILE, Opened, Result};
use serde::Serialize;
use serde_json::{Map, Value as Json};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use zeroize::Zeroizing;

pub struct AppDb {
    /// Write-locked only while a restore swaps the file (EXP-5) or the app locks or
    /// unlocks (LOCK-3, LOCK-7); every other command reads.
    db: RwLock<Option<Database>>,
    /// Cleared from memory when the app locks (NFR-16).
    key: RwLock<Option<Zeroizing<DeviceKey>>>,
    status: RwLock<DbStatus>,
    data_dir: PathBuf,
    /// The OS credential store holding the device key while the lock is off (SEC-2).
    os_store: OsKeyStore,
    /// A recovery key shown to the user but not yet in use (LOCK-4).
    pending_recovery: Mutex<Option<Zeroizing<String>>>,
}

impl AppDb {
    pub fn new(opened: Opened, data_dir: PathBuf, os_store: OsKeyStore) -> Self {
        Self {
            db: RwLock::new(opened.db),
            key: RwLock::new(opened.key.map(Zeroizing::new)),
            status: RwLock::new(opened.status),
            data_dir,
            os_store,
            pending_recovery: Mutex::new(None),
        }
    }
    /// Runs `f` with the open database.
    fn with_db<T>(&self, f: impl FnOnce(&Database) -> Result<T>) -> Result<T> {
        let guard = self.db.read().unwrap_or_else(|p| p.into_inner());
        f(guard.as_ref().ok_or_else(not_open)?)
    }
    fn key(&self) -> Result<Zeroizing<DeviceKey>> {
        let guard = self.key.read().unwrap_or_else(|p| p.into_inner());
        guard.clone().ok_or_else(not_open)
    }
    fn status(&self) -> DbStatus {
        self.status
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }
    fn file_store(&self) -> FileKeyStore {
        FileKeyStore {
            path: self.data_dir.join(KEY_FILE),
        }
    }
}

fn not_open() -> Error {
    Error::Invalid("database is not open".into())
}

#[derive(Serialize)]
pub struct Changes {
    changes: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbInfo {
    path: String,
    size_bytes: u64,
    backups_dir: String,
    /// The device key is in a file in the data folder, not the OS credential store (SEC-2).
    key_file: Option<String>,
    /// Date of the newest automatic backup (EXP-6).
    last_auto_backup: Option<String>,
}

#[tauri::command]
pub fn db_status(state: State<'_, AppDb>) -> DbStatus {
    state.status()
}

#[tauri::command(async)]
pub fn db_query(
    state: State<'_, AppDb>,
    sql: String,
    params: Vec<Json>,
) -> Result<Vec<Map<String, Json>>> {
    state.with_db(|db| db.query(&sql, &params))
}

#[tauri::command(async)]
pub fn db_execute(state: State<'_, AppDb>, sql: String, params: Vec<Json>) -> Result<Changes> {
    state.with_db(|db| {
        Ok(Changes {
            changes: db.execute(&sql, &params)?,
        })
    })
}

#[tauri::command(async)]
pub fn db_transaction(state: State<'_, AppDb>, statements: Vec<Statement>) -> Result<()> {
    state.with_db(|db| db.transaction(&statements))
}

#[tauri::command(async)]
pub fn db_run_script(state: State<'_, AppDb>, sql: String) -> Result<()> {
    state.with_db(|db| db.run_script(&sql))
}

/// Manual backup to a user-chosen path (EXP-4).
#[tauri::command(async)]
pub fn db_backup(state: State<'_, AppDb>, dest_path: String) -> Result<()> {
    let key = state.key()?;
    let key: &DeviceKey = &key;
    state.with_db(|db| db.backup_to(&PathBuf::from(dest_path), key))
}

/// Backup into `<data>/backups/<label>-<unix ms>.lifedb` (pre-migration). Returns the path.
#[tauri::command(async)]
pub fn db_backup_internal(state: State<'_, AppDb>, label: String) -> Result<String> {
    if label.is_empty() || !label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(Error::Invalid("backup label must be [A-Za-z0-9-]".into()));
    }
    let dest = backups::labelled_backup_path(&state.data_dir, &label);
    let key = state.key()?;
    let key: &DeviceKey = &key;
    state.with_db(|db| db.backup_to(&dest, key))?;
    Ok(dest.display().to_string())
}

/// Daily automatic backup, pruned to `keep_count` (EXP-6). Returns the new file's path,
/// or null if today's backup already exists.
#[tauri::command(async)]
pub fn db_auto_backup(
    state: State<'_, AppDb>,
    today: String,
    keep_count: usize,
) -> Result<Option<String>> {
    let key = state.key()?;
    let key: &DeviceKey = &key;
    let created = state
        .with_db(|db| backups::auto_backup(db, key, &state.data_dir, &today, keep_count))
        .inspect_err(|e| log::error!("automatic backup failed: {e}"))?;
    if created.is_some() {
        log::info!("automatic backup written");
    }
    Ok(created.map(|p| p.display().to_string()))
}

/// Replaces the database with a backup (EXP-5). `max_version` is the newest schema this
/// app knows. Returns the path of the automatic copy of the replaced data. The frontend
/// reloads afterwards.
#[tauri::command(async)]
pub fn db_restore(state: State<'_, AppDb>, src_path: String, max_version: i64) -> Result<String> {
    let key = state.key()?;
    let key: &DeviceKey = &key;
    let mut slot = state.db.write().unwrap_or_else(|p| p.into_inner());
    match backups::restore(
        &mut slot,
        key,
        &state.data_dir,
        &PathBuf::from(src_path),
        max_version,
    ) {
        Ok(safety) => {
            log::info!("restored a backup; previous data saved to the backups folder");
            Ok(safety.display().to_string())
        }
        Err(e) => {
            log::warn!("restore refused or failed: {e}");
            Err(e)
        }
    }
}

#[tauri::command]
pub fn db_info(state: State<'_, AppDb>) -> Result<DbInfo> {
    let key_fallback = matches!(
        state.status(),
        DbStatus::Open {
            key_fallback: true,
            ..
        }
    );
    state.with_db(|db| {
        Ok(DbInfo {
            path: db.path().display().to_string(),
            size_bytes: db.size_bytes(),
            backups_dir: state.data_dir.join(BACKUPS_DIR).display().to_string(),
            key_file: key_fallback.then(|| state.data_dir.join(KEY_FILE).display().to_string()),
            last_auto_backup: backups::last_auto_backup(&state.data_dir)?,
        })
    })
}

/// Path of the current log file (DIST-6), for "Open log".
#[tauri::command]
pub fn app_log_file(app: AppHandle) -> Result<String> {
    let dir = app
        .path()
        .app_log_dir()
        .map_err(|e| Error::Invalid(e.to_string()))?;
    Ok(dir
        .join(format!("{}.log", crate::LOG_FILE_STEM))
        .display()
        .to_string())
}

/// Whether this is the developers' test copy (DIST-7).
#[tauri::command]
pub fn app_is_test_copy(app: AppHandle) -> bool {
    crate::identity::is_test_copy(&app.config().identifier)
}

// ───────── exports (V1.5 design §2.4) ─────────
// Passwords and export text are never logged (SEC-3, NFR-16).

/// Writes an export file, encrypted when a password is given (EXP-1..3, EXP-8).
#[tauri::command(async)]
pub fn export_write(path: String, text: String, password: Option<String>) -> Result<()> {
    let password = password.map(zeroize::Zeroizing::new);
    export::write_export(
        &PathBuf::from(path),
        &text,
        password.as_ref().map(|p| p.as_str()),
    )
    .inspect_err(|e| log::warn!("export failed: {e}"))
}

/// Reads an export, decrypting it if protected (IMP-1).
#[tauri::command(async)]
pub fn export_read(path: String, password: Option<String>) -> Result<ReadOutcome> {
    let password = password.map(zeroize::Zeroizing::new);
    export::read_export(&PathBuf::from(path), password.as_ref().map(|p| p.as_str()))
}

/// Writes a new folder of files inside `parent` (EXP-3). Returns the folder's path.
#[tauri::command(async)]
pub fn export_write_folder(parent: String, name: String, files: Vec<ExportFile>) -> Result<String> {
    export::write_folder(&PathBuf::from(parent), &name, &files)
        .map(|p| p.display().to_string())
        .inspect_err(|e| log::warn!("folder export failed: {e}"))
}

// ───────── app lock (V1.5 design §5.4) ─────────
// Secrets arrive in Zeroizing buffers and are never logged (NFR-16).

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// Whether the lock is on, and with what (Settings → Security).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockInfo {
    kind: Option<LockKind>,
}

#[tauri::command]
pub fn lock_info(state: State<'_, AppDb>) -> Result<LockInfo> {
    Ok(LockInfo {
        kind: LockFile::exists(&state.data_dir)
            .then(|| LockFile::read(&state.data_dir).map(|l| l.kind))
            .transpose()?,
    })
}

/// A fresh recovery key to show the user, held until `lock_enable` or
/// `lock_replace_recovery` uses it (LOCK-4).
#[tauri::command]
pub fn lock_new_recovery_key(state: State<'_, AppDb>) -> Result<String> {
    let key = lock::new_recovery_key()?;
    let shown = key.as_str().to_owned();
    *state
        .pending_recovery
        .lock()
        .unwrap_or_else(|p| p.into_inner()) = Some(key);
    Ok(shown)
}

fn take_pending(state: &AppDb) -> Result<Zeroizing<String>> {
    state
        .pending_recovery
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .take()
        .ok_or_else(|| Error::Invalid("no recovery key was shown".into()))
}

/// Turns the lock on with the recovery key last shown (LOCK-1, LOCK-2).
#[tauri::command(async)]
pub fn lock_enable(
    state: State<'_, AppDb>,
    kind: LockKind,
    secret: Zeroizing<String>,
) -> Result<()> {
    if LockFile::exists(&state.data_dir) {
        return Err(Error::Invalid("the lock is already on".into()));
    }
    let key = state.key()?;
    let recovery = take_pending(&state)?;
    let file = state.file_store();
    lock::enable(
        &state.data_dir,
        &key,
        kind,
        &secret,
        &recovery,
        KdfParams::DEFAULT,
        &[&state.os_store, &file],
    )?;
    log::info!("app lock turned on");
    Ok(())
}

/// Unlocks with the lock secret or the recovery key and opens the database (LOCK-3, LOCK-5).
#[tauri::command(async)]
pub fn lock_unlock(state: State<'_, AppDb>, proof: Proof) -> Result<Checked> {
    if !matches!(state.status(), DbStatus::Locked { .. }) {
        return Err(Error::Invalid("the app isn't locked".into()));
    }
    let lock_file = LockFile::read(&state.data_dir)?;
    let (checked, key) = lock::check_proof(&state.data_dir, &lock_file, &proof, now_ms())?;
    let Some(key) = key else {
        log::info!("unlock refused");
        return Ok(checked);
    };
    let path = state.data_dir.join(life_db_core::DB_FILE);
    let db = Database::open(&path, &key)?;
    *state.db.write().unwrap_or_else(|p| p.into_inner()) = Some(db);
    *state.key.write().unwrap_or_else(|p| p.into_inner()) = Some(key);
    *state.status.write().unwrap_or_else(|p| p.into_inner()) = DbStatus::Open {
        path: path.display().to_string(),
        created_now: false,
        key_fallback: false,
    };
    // Copies left by a crash while turning the lock on or off (design §5.4).
    let file = state.file_store();
    lock::remove_stored_keys(&[&state.os_store, &file]);
    log::info!("unlocked");
    Ok(checked)
}

/// Checks a proof while the app is unlocked (changing or turning off the lock).
fn check(state: &AppDb, proof: &Proof) -> Result<(Checked, LockFile)> {
    let lock_file = LockFile::read(&state.data_dir)?;
    let (checked, _) = lock::check_proof(&state.data_dir, &lock_file, proof, now_ms())?;
    Ok((checked, lock_file))
}

/// New PIN or password, after the current one or the recovery key (LOCK-5, LOCK-6).
#[tauri::command(async)]
pub fn lock_change(
    state: State<'_, AppDb>,
    proof: Proof,
    kind: LockKind,
    secret: Zeroizing<String>,
) -> Result<Checked> {
    lock::check_secret(kind, &secret)?;
    let (checked, lock_file) = check(&state, &proof)?;
    if checked == Checked::Ok {
        lock_file
            .with_secret(&*state.key()?, kind, &secret)?
            .write(&state.data_dir)?;
        log::info!("app lock secret changed");
    }
    Ok(checked)
}

/// Replaces the recovery key with the one last shown (LOCK-4).
#[tauri::command(async)]
pub fn lock_replace_recovery(state: State<'_, AppDb>, proof: Proof) -> Result<Checked> {
    let (checked, lock_file) = check(&state, &proof)?;
    if checked == Checked::Ok {
        let recovery = take_pending(&state)?;
        lock_file
            .with_recovery(&*state.key()?, &recovery)?
            .write(&state.data_dir)?;
        log::info!("recovery key replaced");
    }
    Ok(checked)
}

/// Turns the lock off: the key goes back to the OS store or the key file (LOCK-6).
#[tauri::command(async)]
pub fn lock_disable(state: State<'_, AppDb>, proof: Proof) -> Result<Checked> {
    let (checked, _) = check(&state, &proof)?;
    if checked == Checked::Ok {
        let file = state.file_store();
        let used = lock::disable(&state.data_dir, &*state.key()?, &[&state.os_store, &file])?;
        let mut status = state.status.write().unwrap_or_else(|p| p.into_inner());
        if let DbStatus::Open { key_fallback, .. } = &mut *status {
            *key_fallback = used == 1;
        }
        log::info!("app lock turned off");
    }
    Ok(checked)
}

/// Locks now: closes the database and clears the key from memory (LOCK-7). The frontend
/// reloads afterwards, which clears everything it held.
#[tauri::command]
pub fn lock_now(state: State<'_, AppDb>) -> Result<()> {
    let lock_file = LockFile::read(&state.data_dir)?;
    *state.db.write().unwrap_or_else(|p| p.into_inner()) = None;
    *state.key.write().unwrap_or_else(|p| p.into_inner()) = None;
    *state.status.write().unwrap_or_else(|p| p.into_inner()) = DbStatus::Locked {
        kind: lock_file.kind,
    };
    log::info!("locked");
    Ok(())
}

// ───────── AI companion (V1.4.0 design §3.1) ─────────

/// The HTTP client, made on first use, and the requests that can be cancelled.
#[derive(Default)]
pub struct Ai {
    http: OnceLock<AiResult<AiHttp>>,
    requests: AiRequests,
}

impl Ai {
    fn http(&self) -> AiResult<&AiHttp> {
        let http = self.http.get_or_init(AiHttp::new).as_ref();
        http.map_err(Clone::clone)
    }

    fn client(&self, to: &Connection) -> AiResult<AiClient> {
        AiClient::connect(self.http()?, to)
    }
}

/// Whether the AI program runs, and its models (AI-2).
#[tauri::command]
pub async fn ai_status(ai: State<'_, Ai>, connection: Connection) -> AiResult<AiStatus> {
    ai.client(&connection)?.status().await
}

/// Looks for AI programs on the usual ports of this computer, once (AI-21).
#[tauri::command]
pub async fn ai_find_programs(ai: State<'_, Ai>) -> AiResult<Vec<FoundProgram>> {
    Ok(find_programs(ai.http()?).await)
}

/// Downloads a model through Ollama, with progress (AI-3).
#[tauri::command]
pub async fn ai_pull(
    ai: State<'_, Ai>,
    connection: Connection,
    request_id: String,
    model: String,
    channel: Channel<PullProgress>,
) -> AiResult<()> {
    let client = ai.client(&connection)?;
    let pull = client.pull(&model, |p| channel.send(p).is_ok());
    ai.requests.run(request_id, pull).await
}

/// One whole reply in the shape of a JSON schema (AI-10).
#[tauri::command]
pub async fn ai_route(
    ai: State<'_, Ai>,
    connection: Connection,
    request_id: String,
    model: String,
    messages: Vec<ChatMessage>,
    schema: Json,
) -> AiResult<String> {
    let client = ai.client(&connection)?;
    let route = client.route(&model, &messages, &schema);
    ai.requests.run(request_id, route).await
}

/// Whether a model can answer in the shape of a schema (AI-22). May have to load the model.
#[tauri::command]
pub async fn ai_check(
    ai: State<'_, Ai>,
    connection: Connection,
    request_id: String,
    model: String,
) -> AiResult<bool> {
    let client = ai.client(&connection)?;
    ai.requests.run(request_id, client.check(&model)).await
}

/// A vector for each text, in the same order (SEM-1).
#[tauri::command]
pub async fn ai_embed(
    ai: State<'_, Ai>,
    connection: Connection,
    request_id: String,
    model: String,
    inputs: Vec<String>,
) -> AiResult<Vec<Vec<f32>>> {
    let client = ai.client(&connection)?;
    let embed = client.embed(&model, &inputs);
    ai.requests.run(request_id, embed).await
}

/// Streams an answer (AI-6). Returns how many tokens were sent: a channel keeps their order,
/// but the last ones can reach the frontend after this result.
#[tauri::command]
pub async fn ai_chat(
    ai: State<'_, Ai>,
    connection: Connection,
    request_id: String,
    model: String,
    messages: Vec<ChatMessage>,
    channel: Channel<String>,
) -> AiResult<u32> {
    let mut sent = 0;
    let client = ai.client(&connection)?;
    let chat = client.chat(&model, &messages, |token| {
        sent += 1;
        channel.send(token).is_ok()
    });
    ai.requests.run(request_id, chat).await?;
    Ok(sent)
}

/// Stops a download, a route or an answer. Does nothing if it has already ended.
#[tauri::command]
pub fn ai_cancel(ai: State<'_, Ai>, request_id: String) {
    ai.requests.cancel(&request_id);
}
