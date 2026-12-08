//! Signed-in provider accounts.
//!
//! Only metadata lives here. Session cookies are kept by the platform
//! webview's isolated profile for the account, never in this database.

use rusqlite::{OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{Database, Result};
use crate::error::StorageError;
use crate::ids::{AccountId, ProviderId};
use crate::now_ms;

/// A signed-in account of one provider.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Account {
    pub id: AccountId,
    pub provider: ProviderId,
    /// User-editable name shown in the UI.
    pub label: String,
    #[ts(optional)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handle: Option<String>,
    #[ts(optional)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
    pub status: AccountStatus,
    #[ts(type = "number")]
    pub created_at: i64,
    #[ts(optional, type = "number")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_used_at: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum AccountStatus {
    Active,
    /// The provider rejected the session; the user must sign in again.
    Expired,
}

impl AccountStatus {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Expired => "expired",
        }
    }
}

/// Data for creating an account.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewAccount {
    pub id: AccountId,
    pub provider: ProviderId,
    pub label: String,
    pub handle: Option<String>,
    pub avatar_url: Option<String>,
}

fn from_row(row: &Row<'_>) -> rusqlite::Result<Account> {
    let status: String = row.get("status")?;
    Ok(Account {
        id: row.get("id")?,
        provider: row.get("provider")?,
        label: row.get("label")?,
        handle: row.get("handle")?,
        avatar_url: row.get("avatar_url")?,
        status: if status == "expired" {
            AccountStatus::Expired
        } else {
            AccountStatus::Active
        },
        created_at: row.get("created_at")?,
        last_used_at: row.get("last_used_at")?,
    })
}

impl Database {
    pub fn list_accounts(&self) -> Result<Vec<Account>> {
        self.with(|conn| {
            let mut stmt = conn.prepare("SELECT * FROM accounts ORDER BY provider, created_at")?;
            let rows = stmt.query_map([], from_row)?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })
    }

    pub fn get_account(&self, id: AccountId) -> Result<Account> {
        self.with(|conn| {
            conn.query_row("SELECT * FROM accounts WHERE id = ?1", [id], from_row)
                .optional()?
                .ok_or(StorageError::NotFound("account"))
        })
    }

    pub fn create_account(&self, new: NewAccount) -> Result<Account> {
        let now = now_ms();
        self.with(|conn| {
            conn.execute(
                "INSERT INTO accounts (id, provider, label, handle, avatar_url, status, created_at, last_used_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6, ?6)",
                (
                    new.id,
                    new.provider,
                    &new.label,
                    &new.handle,
                    &new.avatar_url,
                    now,
                ),
            )?;
            Ok(())
        })?;
        self.get_account(new.id)
    }

    pub fn rename_account(&self, id: AccountId, label: &str) -> Result<Account> {
        self.update_account(id, "label", label)
    }

    pub fn set_account_status(&self, id: AccountId, status: AccountStatus) -> Result<Account> {
        self.update_account(id, "status", status.as_str())
    }

    /// Refreshes profile details learned after login.
    pub fn set_account_profile(
        &self,
        id: AccountId,
        handle: Option<&str>,
        avatar_url: Option<&str>,
    ) -> Result<Account> {
        self.with(|conn| {
            conn.execute(
                "UPDATE accounts SET handle = coalesce(?2, handle), avatar_url = coalesce(?3, avatar_url),
                 status = 'active' WHERE id = ?1",
                (id, handle, avatar_url),
            )?;
            Ok(())
        })?;
        self.get_account(id)
    }

    pub fn touch_account(&self, id: AccountId) -> Result<()> {
        self.with(|conn| {
            conn.execute(
                "UPDATE accounts SET last_used_at = ?2 WHERE id = ?1",
                (id, now_ms()),
            )?;
            Ok(())
        })
    }

    /// Deletes the account. Feeds using it fall back to guest mode.
    pub fn delete_account(&self, id: AccountId) -> Result<()> {
        self.with(|conn| {
            conn.execute("DELETE FROM accounts WHERE id = ?1", [id])?;
            Ok(())
        })
    }

    fn update_account(&self, id: AccountId, column: &'static str, value: &str) -> Result<Account> {
        let changed = self.with(|conn| {
            Ok(conn.execute(
                &format!("UPDATE accounts SET {column} = ?2 WHERE id = ?1"),
                (id, value),
            )?)
        })?;
        if changed == 0 {
            return Err(StorageError::NotFound("account"));
        }
        self.get_account(id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn new_account(provider: ProviderId) -> NewAccount {
        NewAccount {
            id: AccountId::new(),
            provider,
            label: "Main".into(),
            handle: None,
            avatar_url: None,
        }
    }

    #[test]
    fn account_lifecycle() {
        let db = Database::open_in_memory().unwrap();
        let account = db.create_account(new_account(ProviderId::TikTok)).unwrap();
        assert_eq!(account.status, AccountStatus::Active);

        let account = db
            .set_account_profile(account.id, Some("me"), None)
            .unwrap();
        assert_eq!(account.handle.as_deref(), Some("me"));

        let account = db
            .set_account_status(account.id, AccountStatus::Expired)
            .unwrap();
        assert_eq!(account.status, AccountStatus::Expired);

        let renamed = db.rename_account(account.id, "Work").unwrap();
        assert_eq!(renamed.label, "Work");

        db.create_account(new_account(ProviderId::Instagram))
            .unwrap();
        assert_eq!(db.list_accounts().unwrap().len(), 2);

        db.delete_account(account.id).unwrap();
        assert!(matches!(
            db.get_account(account.id),
            Err(StorageError::NotFound(_))
        ));
        assert!(db.rename_account(account.id, "x").is_err());
    }
}
