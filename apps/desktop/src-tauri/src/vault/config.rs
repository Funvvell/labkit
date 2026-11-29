use std::fs::{self, File, OpenOptions};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use fs2::FileExt;
use serde_json::{json, Value};

use crate::config_name::validate_config_name;
use crate::error::{AppError, Result};

static CONFIG_LOCK: Mutex<()> = Mutex::new(());

fn config_directory_name() -> Result<&'static str> {
    let name = option_env!("LABKIT_CONFIG_NAME").unwrap_or("LabKit");
    validate_config_name(name).map_err(AppError::invalid)?;
    Ok(name)
}

pub fn config_path() -> Result<PathBuf> {
    let name = config_directory_name()?;
    #[cfg(windows)]
    {
        let app_data =
            std::env::var_os("APPDATA").ok_or_else(|| AppError::io("APPDATA is not available"))?;
        Ok(PathBuf::from(app_data).join(name).join("config.json"))
    }
    #[cfg(not(windows))]
    {
        if let Some(config_home) = std::env::var_os("XDG_CONFIG_HOME") {
            return Ok(PathBuf::from(config_home).join(name).join("config.json"));
        }
        let home = std::env::var_os("HOME").ok_or_else(|| AppError::io("HOME is not available"))?;
        Ok(PathBuf::from(home)
            .join(".config")
            .join(name)
            .join("config.json"))
    }
}

pub fn read_config() -> Result<Value> {
    with_config_lock(read_config_at)
}

fn read_config_at(path: &Path) -> Result<Value> {
    match fs::read(path) {
        Ok(bytes) => {
            let value: Value = serde_json::from_slice(&bytes)?;
            if !value.is_object() {
                return Err(AppError::invalid("config.json must contain a JSON object"));
            }
            Ok(value)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(json!({})),
        Err(error) => Err(error.into()),
    }
}

pub fn write_config(config: &Value) -> Result<()> {
    if !config.is_object() {
        return Err(AppError::invalid("config must be a JSON object"));
    }
    with_config_lock(|path| write_config_at(path, config))
}

fn write_config_at(path: &Path, config: &Value) -> Result<()> {
    if !config.is_object() {
        return Err(AppError::invalid("config must be a JSON object"));
    }
    let mut current = read_config_at(path)?;
    let target = current
        .as_object_mut()
        .ok_or_else(|| AppError::invalid("config.json must contain a JSON object"))?;
    for (key, value) in config
        .as_object()
        .ok_or_else(|| AppError::invalid("config must be a JSON object"))?
    {
        target.insert(key.clone(), value.clone());
    }
    write_config_unlocked(path, &current)
}

fn write_config_unlocked(path: &Path, config: &Value) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut pretty = serde_json::to_vec_pretty(config)?;
    pretty.push(b'\n');
    crate::vault::atomic::write_atomic(path, &pretty)
}

pub fn remember_vault(path: &Path) -> Result<()> {
    with_config_lock(|config_path| remember_vault_at(config_path, path))
}

fn remember_vault_at(config_path: &Path, path: &Path) -> Result<()> {
    let mut config = read_config_at(config_path)?;
    let object = config
        .as_object_mut()
        .ok_or_else(|| AppError::invalid("config.json must contain a JSON object"))?;
    let value = Value::String(path.to_string_lossy().into_owned());
    object.insert("lastVaultPath".to_owned(), value.clone());
    object.insert("vaultPath".to_owned(), value);
    write_config_unlocked(config_path, &config)
}

fn with_config_lock<T>(operation: impl FnOnce(&Path) -> Result<T>) -> Result<T> {
    let _process_guard = CONFIG_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let path = config_path()?;
    let _file_lock = lock_config_file(&path)?;
    operation(&path)
}

fn lock_config_file(path: &Path) -> Result<File> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::io("config path has no parent"))?;
    fs::create_dir_all(parent)?;
    let lock_path = path.with_extension("json.lock");
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(lock_path)?;
    file.lock_exclusive()?;
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Map;
    use std::process::Command;

    #[test]
    fn config_name_uses_the_validated_compile_time_value() {
        let expected = option_env!("LABKIT_CONFIG_NAME").unwrap_or("LabKit");
        assert_eq!(config_directory_name().unwrap(), expected);
    }

    #[test]
    fn cross_process_config_writer_helper() {
        let Some(path) = std::env::var_os("LABKIT_CONFIG_TEST_PATH") else {
            return;
        };
        let prefix = std::env::var("LABKIT_CONFIG_TEST_PREFIX").expect("writer prefix");
        let path = PathBuf::from(path);
        for index in 0..12 {
            let mut update = Map::new();
            update.insert(format!("{prefix}_{index}"), json!(index));
            write_config_at(&path, &Value::Object(update)).unwrap();
            remember_vault_at(&path, Path::new(&format!("{prefix}-vault-{index}"))).unwrap();
        }
    }

    #[test]
    fn cross_process_read_merge_write_and_remember_are_serialized() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("config.json");
        write_config_at(&path, &json!({"kept": true})).unwrap();

        let mut children = Vec::new();
        for index in 0..6 {
            let child = Command::new(std::env::current_exe().unwrap())
                .arg("--exact")
                .arg("vault::config::tests::cross_process_config_writer_helper")
                .arg("--nocapture")
                .env("LABKIT_CONFIG_TEST_PATH", &path)
                .env("LABKIT_CONFIG_TEST_PREFIX", format!("child{index}"))
                .spawn()
                .unwrap();
            children.push(child);
        }
        for index in 0..12 {
            let mut update = Map::new();
            update.insert(format!("parent_{index}"), json!(index));
            write_config_at(&path, &Value::Object(update)).unwrap();
            remember_vault_at(&path, Path::new(&format!("parent-vault-{index}"))).unwrap();
        }
        for child in children {
            let output = child.wait_with_output().unwrap();
            assert!(
                output.status.success(),
                "config writer failed: {}",
                String::from_utf8_lossy(&output.stderr)
            );
        }

        let config = read_config_at(&path).unwrap();
        assert_eq!(config["kept"], true);
        for index in 0..6 {
            for entry in 0..12 {
                assert_eq!(config[format!("child{index}_{entry}")], entry);
            }
        }
        for index in 0..12 {
            assert_eq!(config[format!("parent_{index}")], index);
        }
        let last_vault = config["lastVaultPath"].as_str().unwrap();
        assert_eq!(config["vaultPath"], last_vault);
        assert!(last_vault.contains("-vault-"));
        assert!(path.with_extension("json.lock").is_file());
        assert!(!fs::read_dir(temp.path()).unwrap().any(|entry| entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with(".labkit-write.")));
    }
}
