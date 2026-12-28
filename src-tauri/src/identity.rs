//! Which Life DB this is (DIST-7): the user's real one, or the developers' test copy. Data,
//! logs and settings follow Tauri's identifier by themselves; the keyring entry, the updater
//! and the development guard are decided here.

/// Keyring service of the device key (SEC-2). Never change the real one: it holds users' keys.
const KEYRING_SERVICE: &str = "life-db";
const KEYRING_SERVICE_TEST: &str = "life-db-test";

/// Shown, and printed, when a development build has the real identity.
pub const REFUSAL: &str = "Development runs must use the test copy: npm run tauri:test";

/// Set by `tauri.test.conf.json`.
pub fn is_test_copy(identifier: &str) -> bool {
    identifier.ends_with(".dev")
}

pub fn keyring_service(identifier: &str) -> &'static str {
    if is_test_copy(identifier) {
        KEYRING_SERVICE_TEST
    } else {
        KEYRING_SERVICE
    }
}

/// The test copy never updates itself into the real app.
pub fn has_updater(identifier: &str) -> bool {
    !is_test_copy(identifier)
}

/// A development build must not open the user's real data. Release builds always start.
pub fn must_refuse(identifier: &str, debug_build: bool) -> bool {
    debug_build && !is_test_copy(identifier)
}

#[cfg(test)]
mod tests {
    use super::*;

    const REAL: &str = "com.lifedb.app";
    const TEST: &str = "com.lifedb.app.dev";

    fn identifier_in(config: &str) -> String {
        let config: serde_json::Value = serde_json::from_str(config).unwrap();
        config["identifier"].as_str().unwrap().to_owned()
    }

    #[test]
    fn the_config_files_have_these_identifiers() {
        assert_eq!(identifier_in(include_str!("../tauri.conf.json")), REAL);
        assert_eq!(identifier_in(include_str!("../tauri.test.conf.json")), TEST);
    }

    #[test]
    fn the_test_copy_has_its_own_key() {
        assert_eq!(keyring_service(REAL), "life-db");
        assert_eq!(keyring_service(TEST), "life-db-test");
    }

    #[test]
    fn only_the_real_app_updates() {
        assert!(has_updater(REAL));
        assert!(!has_updater(TEST));
    }

    #[test]
    fn a_development_build_refuses_the_real_identity() {
        assert!(must_refuse(REAL, true));
        assert!(!must_refuse(TEST, true));
        assert!(!must_refuse(REAL, false));
        assert!(!must_refuse(TEST, false));
    }
}
