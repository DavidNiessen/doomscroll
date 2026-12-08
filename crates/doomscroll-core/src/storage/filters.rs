//! Persistence of user-defined filter rules.

use rusqlite::{ErrorCode, params};

use super::{Database, Result};
use crate::error::StorageError;
use crate::filter::{FilterRule, FilterRuleKind};
use crate::ids::ProviderId;
use crate::now_ms;

impl Database {
    pub fn list_filter_rules(&self) -> Result<Vec<FilterRule>> {
        self.with(|conn| {
            let rules = conn
                .prepare("SELECT * FROM filter_rules ORDER BY created_at DESC, value")?
                .query_map([], |row| {
                    Ok(FilterRule {
                        id: row.get("id")?,
                        kind: row.get("kind")?,
                        value: row.get("value")?,
                        provider: row.get("provider")?,
                        created_at: row.get("created_at")?,
                    })
                })?
                .collect::<rusqlite::Result<_>>()?;
            Ok(rules)
        })
    }

    /// Adds a rule. Adding an existing rule returns the existing one.
    pub fn add_filter_rule(
        &self,
        kind: FilterRuleKind,
        value: &str,
        provider: Option<ProviderId>,
    ) -> Result<FilterRule> {
        let value = value.trim().trim_start_matches(['#', '@']).trim();
        if value.is_empty() {
            return Err(StorageError::Invalid(
                "filter value must not be empty".into(),
            ));
        }
        let value = if kind == FilterRuleKind::Creator {
            value.to_owned()
        } else {
            value.to_lowercase()
        };
        let rule = FilterRule {
            id: uuid::Uuid::now_v7().to_string(),
            kind,
            value,
            provider,
            created_at: now_ms(),
        };
        let inserted = self.with(|conn| {
            match conn.execute(
                "INSERT INTO filter_rules (id, kind, value, provider, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![rule.id, kind, rule.value, provider, rule.created_at],
            ) {
                Ok(_) => Ok(true),
                Err(rusqlite::Error::SqliteFailure(e, _))
                    if e.code == ErrorCode::ConstraintViolation =>
                {
                    Ok(false)
                }
                Err(e) => Err(e.into()),
            }
        })?;
        if inserted {
            return Ok(rule);
        }
        self.list_filter_rules()?
            .into_iter()
            .find(|r| r.kind == kind && r.value == rule.value && r.provider == provider)
            .ok_or(StorageError::NotFound("filter rule"))
    }

    pub fn remove_filter_rule(&self, id: &str) -> Result<()> {
        self.with(|conn| {
            conn.execute("DELETE FROM filter_rules WHERE id = ?1", [id])?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rules_are_normalized_and_unique() {
        let db = Database::open_in_memory().unwrap();
        let a = db
            .add_filter_rule(FilterRuleKind::Hashtag, " #Spoilers ", None)
            .unwrap();
        assert_eq!(a.value, "spoilers");
        let again = db
            .add_filter_rule(FilterRuleKind::Hashtag, "spoilers", None)
            .unwrap();
        assert_eq!(again.id, a.id);

        let creator = db
            .add_filter_rule(
                FilterRuleKind::Creator,
                "@SomeOne",
                Some(ProviderId::TikTok),
            )
            .unwrap();
        assert_eq!(creator.value, "SomeOne");
        // the same creator on another provider is a different rule
        db.add_filter_rule(FilterRuleKind::Creator, "SomeOne", None)
            .unwrap();
        assert_eq!(db.list_filter_rules().unwrap().len(), 3);

        assert!(
            db.add_filter_rule(FilterRuleKind::Keyword, " ", None)
                .is_err()
        );

        db.remove_filter_rule(&a.id).unwrap();
        assert_eq!(db.list_filter_rules().unwrap().len(), 2);
    }
}
