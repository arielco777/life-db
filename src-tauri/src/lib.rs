mod commands;
mod identity;

use life_db_core::DbStatus;
use life_db_core::keystore::OsKeyStore;
use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind};

/// Keyring account for the device key (SEC-2); the service is in `identity.rs`.
const KEYRING_ACCOUNT: &str = "device-key";

/// `<app log dir>/life-db.log`, rotated at 1 MB keeping 5 old files (DIST-6).
pub const LOG_FILE_STEM: &str = "life-db";

/// Errors, warnings and app events only. Nothing logged may contain user content (SEC-3):
/// no SQL parameters, journal text or habit names.
fn log_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_log::Builder::new()
        .clear_targets()
        .target(Target::new(TargetKind::LogDir {
            file_name: Some(LOG_FILE_STEM.into()),
        }))
        .target(Target::new(TargetKind::Stdout))
        .level(log::LevelFilter::Info)
        .max_file_size(1_000_000)
        .rotation_strategy(RotationStrategy::KeepSome(5))
        .build()
}

/// Says how to start the test copy, and quits. Without windows no webview starts, and the log
/// plugin isn't loaded, so nothing is written to the real app's folders.
fn refuse_to_start(mut context: tauri::Context) {
    eprintln!("{}", identity::REFUSAL);
    context.config_mut().app.windows.clear();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle().clone();
            app.dialog()
                .message(identity::REFUSAL)
                .title("Life DB")
                .kind(MessageDialogKind::Error)
                .show(move |_| handle.exit(1));
            Ok(())
        })
        .run(context)
        .expect("error while running Life DB");
}

pub fn run() {
    let context = tauri::generate_context!();
    let identifier = context.config().identifier.clone();
    // DIST-7: before anything is opened, windows included.
    if identity::must_refuse(&identifier, cfg!(debug_assertions)) {
        return refuse_to_start(context);
    }
    let mut builder = tauri::Builder::default();
    if identity::has_updater(&identifier) {
        // DIST-2: signed updates from GitHub Releases, checked from Rust (not the webview).
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    builder
        .plugin(log_plugin())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .setup(move |app| {
            log::info!("Life DB {} starting", app.package_info().version);
            let data_dir = app.path().app_data_dir()?;
            let store = OsKeyStore::new(identity::keyring_service(&identifier), KEYRING_ACCOUNT);
            let opened = life_db_core::open_app_database(&data_dir, &store);
            match &opened.status {
                DbStatus::Open {
                    created_now,
                    key_fallback,
                    ..
                } => log::info!("database open (new: {created_now}, key in file: {key_fallback})"),
                DbStatus::KeyMissing { .. } => log::error!("database key missing"),
                DbStatus::Error { message } => log::error!("database failed to open: {message}"),
                DbStatus::Locked { .. } => log::info!("app lock on; waiting for unlock"),
            }
            app.manage(commands::AppDb::new(opened, data_dir, store));
            app.manage(commands::Ai::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::db_status,
            commands::db_query,
            commands::db_execute,
            commands::db_transaction,
            commands::db_run_script,
            commands::db_backup,
            commands::db_backup_internal,
            commands::db_auto_backup,
            commands::db_restore,
            commands::db_info,
            commands::app_log_file,
            commands::app_is_test_copy,
            commands::export_write,
            commands::export_read,
            commands::export_write_folder,
            commands::lock_info,
            commands::lock_new_recovery_key,
            commands::lock_enable,
            commands::lock_unlock,
            commands::lock_change,
            commands::lock_replace_recovery,
            commands::lock_disable,
            commands::lock_now,
            commands::ai_status,
            commands::ai_pull,
            commands::ai_check,
            commands::ai_find_programs,
            commands::ai_route,
            commands::ai_chat,
            commands::ai_embed,
            commands::ai_cancel,
        ])
        .run(context)
        .expect("error while running Life DB");
}
