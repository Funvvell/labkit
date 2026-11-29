pub mod db;
pub mod error;
pub mod hash;
pub mod query;
pub mod schema;
pub mod types;

pub use db::{IndexDb, THUMB_CACHE_LIMIT};
pub use error::{IndexError, Result};
pub use hash::{
    full_hash_reader, hash_file, hash_reader, normalize_path_key, random_file_id,
    sample_hash_reader,
};
pub use query::{escape_like, fts_query, parse_query};
pub use schema::{SCHEMA_SQL, SCHEMA_VERSION};
pub use types::{
    DocHit, DocumentInput, FileEntry, HashKind, IndexStats, RootKind, RootRecord, RootSpec,
    RootStatus, ScanReport, SearchHit, SearchQuery, ThumbRecord,
};
