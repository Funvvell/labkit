pub(crate) fn validate_config_name(name: &str) -> std::result::Result<(), String> {
    let invalid = name.is_empty()
        || name == "."
        || name == ".."
        || name.ends_with('.')
        || name.ends_with(' ')
        || name.contains(['/', '\\'])
        || name.chars().any(|character| {
            character.is_control() || matches!(character, '<' | '>' | ':' | '"' | '|' | '?' | '*')
        })
        || is_windows_reserved_name(name);

    if invalid {
        return Err(format!(
            "LABKIT_CONFIG_NAME {name:?} is invalid: expected a non-empty single Windows path component without separators, drive or UNC syntax, control/invalid characters, reserved device names, or trailing dots/spaces"
        ));
    }
    Ok(())
}

fn is_windows_reserved_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name);
    let stem = stem.trim_end_matches([' ', '.']);
    let upper = stem.to_ascii_uppercase();
    if matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL") {
        return true;
    }
    for prefix in ["COM", "LPT"] {
        if let Some(suffix) = upper.strip_prefix(prefix) {
            if matches!(
                suffix,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            ) {
                return true;
            }
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::validate_config_name;

    #[test]
    fn accepts_safe_single_windows_components() {
        for name in ["LabKit", "LabKit Test", "labkit-2.0", "研究库", "LabKit$"] {
            assert!(validate_config_name(name).is_ok(), "{name:?}");
        }
    }

    #[test]
    fn rejects_unsafe_or_ambiguous_windows_components() {
        for name in [
            "",
            ".",
            "..",
            "../LabKit",
            "LabKit/Test",
            "LabKit\\Test",
            "C:LabKit",
            "C:\\LabKit",
            "\\\\server\\share\\LabKit",
            "LabKit\u{0}Test",
            "LabKit\u{1f}Test",
            "LabKit\u{7f}Test",
            "LabKit:Test",
            "LabKit?Test",
            "LabKit*Test",
            "LabKit\"Test",
            "LabKit<Test",
            "LabKit>Test",
            "LabKit|Test",
            "LabKit.",
            "LabKit ",
            "CON",
            "con.txt",
            "PRN",
            "AUX.log",
            "NUL",
            "COM1",
            "com9.txt",
            "LPT1",
            "lpt9.log",
            "COM¹",
            "LPT²",
        ] {
            assert!(validate_config_name(name).is_err(), "{name:?}");
        }
    }
}
