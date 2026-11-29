use chrono::NaiveDate;

use crate::error::IndexError;
use crate::types::SearchQuery;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QueryError(pub String);

pub fn parse_query(raw: &str) -> std::result::Result<SearchQuery, QueryError> {
    if raw.chars().count() > 512 {
        return Err(QueryError("query exceeds 512 characters".into()));
    }
    let mut query = SearchQuery {
        limit: Some(200),
        ..SearchQuery::default()
    };
    let mut free = Vec::new();
    for token in split_tokens(raw) {
        let lower = token.to_ascii_lowercase();
        if let Some(value) = lower.strip_prefix("ext:") {
            query.ext = Some(value.trim_start_matches('.').to_owned());
        } else if let Some(value) = token.strip_prefix("path:") {
            query.path = Some(value.replace('\\', "/").to_lowercase());
        } else if let Some(value) = lower.strip_prefix("type:") {
            query.kind = Some(value.to_owned());
        } else if let Some(value) = lower.strip_prefix("size:") {
            apply_size(&mut query, value)?;
        } else if let Some(value) = lower.strip_prefix("modified:") {
            query.modified_after_ms = Some(parse_modified(value)?);
        } else if let Some(value) = token.strip_prefix("root:") {
            query.root_id = Some(value.to_owned());
        } else if !token.is_empty() {
            free.push(token);
        }
    }
    query.text = free.join(" ");
    Ok(query)
}

fn split_tokens(raw: &str) -> Vec<String> {
    let mut output = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    for character in raw.chars() {
        match character {
            '"' => quoted = !quoted,
            character if character.is_whitespace() && !quoted => {
                if !current.is_empty() {
                    output.push(std::mem::take(&mut current));
                }
            }
            character => current.push(character),
        }
    }
    if !current.is_empty() {
        output.push(current);
    }
    output
}

fn apply_size(query: &mut SearchQuery, value: &str) -> std::result::Result<(), QueryError> {
    let (operation, number) = if let Some(rest) = value.strip_prefix(">=") {
        (">=", rest)
    } else if let Some(rest) = value.strip_prefix("<=") {
        ("<=", rest)
    } else if let Some(rest) = value.strip_prefix('>') {
        (">", rest)
    } else if let Some(rest) = value.strip_prefix('<') {
        ("<", rest)
    } else {
        ("=", value)
    };
    let bytes = parse_size(number)?;
    match operation {
        ">" => query.min_size = Some(bytes.saturating_add(1)),
        ">=" => query.min_size = Some(bytes),
        "<" => query.max_size = Some(bytes.saturating_sub(1)),
        "<=" => query.max_size = Some(bytes),
        "=" => {
            query.min_size = Some(bytes);
            query.max_size = Some(bytes);
        }
        _ => unreachable!(),
    }
    Ok(())
}

fn parse_size(value: &str) -> std::result::Result<i64, QueryError> {
    let lower = value.trim().to_lowercase();
    let split = lower
        .find(|character: char| !(character.is_ascii_digit() || character == '.'))
        .unwrap_or(lower.len());
    let number: f64 = lower[..split]
        .parse()
        .map_err(|_| QueryError(format!("invalid size: {value}")))?;
    let multiplier = match lower[split..].trim() {
        "" | "b" => 1.0,
        "kb" | "k" => 1024.0,
        "mb" | "m" => 1024.0 * 1024.0,
        "gb" | "g" => 1024.0 * 1024.0 * 1024.0,
        unit => return Err(QueryError(format!("unknown size unit: {unit}"))),
    };
    if !number.is_finite() || number < 0.0 {
        return Err(QueryError(format!("invalid size: {value}")));
    }
    Ok((number * multiplier).round().min(i64::MAX as f64) as i64)
}

fn parse_modified(value: &str) -> std::result::Result<i64, QueryError> {
    let value = value.trim_start_matches(['>', '=', '<']);
    let date = NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .map_err(|_| QueryError("modified date must be YYYY-MM-DD".into()))?;
    Ok(date
        .and_hms_opt(0, 0, 0)
        .ok_or_else(|| QueryError("invalid date".into()))?
        .and_utc()
        .timestamp_millis())
}

pub fn escape_like(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

pub fn fts_query(value: &str) -> Option<String> {
    let tokens: Vec<String> = value
        .split_whitespace()
        .map(|token| format!("\"{}\"", token.replace('"', "\"\"")))
        .filter(|token| token.len() > 2)
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" AND "))
    }
}

impl From<QueryError> for IndexError {
    fn from(value: QueryError) -> Self {
        Self::InvalidQuery(value.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_filters_and_quoted_text() {
        let query = parse_query(
            "\"western blot\" ext:.CSV path:raw/2026 size:>10mb modified:>2026-11-01 root:self",
        )
        .unwrap();
        assert_eq!(query.text, "western blot");
        assert_eq!(query.ext.as_deref(), Some("csv"));
        assert_eq!(query.min_size, Some(10 * 1024 * 1024 + 1));
        assert_eq!(query.root_id.as_deref(), Some("self"));
        assert!(query.modified_after_ms.is_some());
    }

    #[test]
    fn rejects_invalid_filters_and_escapes_like_patterns() {
        assert!(parse_query("size:>lots").is_err());
        assert!(parse_query("modified:>2026-02-30").is_err());
        assert!(parse_query("\"unterminated").is_ok());
        assert_eq!(escape_like("%_\\"), "\\%\\_\\\\");
    }

    #[test]
    fn fts_input_is_quoted() {
        assert_eq!(fts_query("a\"b").as_deref(), Some("\"a\"\"b\""));
        assert!(fts_query("%_*").is_some());
    }
}
