//! Who a walk acts as and the only two repositories it may touch on GitHub:
//! read once, when the server starts, from the walk's own configuration
//! (`walk.env`, outside the repository, which `ply-test-mcp-wrapper.sh`
//! exports; docs/app-tester/DESIGN.md, "Walk configuration"). No account is
//! named in this code. A missing or malformed value stops the server with one
//! line saying which: no tool ever runs with a guessed name.
//!
//! The configuration says whose the two repositories are, never which ones:
//! their names are fixed here and their owner is the test owner, so a typo or
//! a pasted name can't point a read or the one write at another repository.

pub const SANDBOX_NAME: &str = "plyloft-ci-sandbox";
pub const TEAM_NAME: &str = "plyloft-test-team";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WalkIdentity {
    owner_login: String,
    owner_id: String,
    member_login: String,
    member_id: String,
    sandbox_repo: String,
    team_repo: String,
}

impl WalkIdentity {
    pub fn from_env() -> Result<Self, String> {
        Self::from_vars(|name| std::env::var(name).ok())
    }

    pub fn from_vars(var: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let get = |name: &str| {
            let value = var(name).unwrap_or_default();
            if value.is_empty() {
                return Err(format!(
                    "{name} is not set: put it in scripts/app-tester/walk.env (copy walk.env.example), then run scripts/app-tester/build-mcp.sh, and start the server through its wrapper"
                ));
            }
            Ok(value)
        };
        let login = |name: &str| {
            let value = get(name)?;
            if value.starts_with("your-") {
                return Err(format!("{name} still holds the example's placeholder: put the test account's login in walk.env"));
            }
            if !is_login(&value) {
                return Err(format!("{name}: {value:?} is not a GitHub login"));
            }
            Ok(value)
        };
        let id = |name: &str| {
            let value = get(name)?;
            if !value.bytes().all(|b| b.is_ascii_digit()) || value.starts_with('0') {
                return Err(format!("{name}: {value:?} is not an account's number"));
            }
            Ok(value)
        };
        let owner_login = login("PLY_WALK_OWNER_LOGIN")?;
        let owner_id = id("PLY_WALK_OWNER_ID")?;
        let member_login = login("PLY_WALK_MEMBER_LOGIN")?;
        let member_id = id("PLY_WALK_MEMBER_ID")?;
        if owner_login.eq_ignore_ascii_case(&member_login) || owner_id == member_id {
            return Err("PLY_WALK_OWNER_* and PLY_WALK_MEMBER_* name the same account: a team walk needs two".into());
        }
        let repo = |name: &str, fixed: &str| {
            let value = get(name)?;
            let allowed = format!("{owner_login}/{fixed}");
            if value != allowed {
                return Err(format!("{name}: {value:?} is not {allowed}, the only one a walk may use"));
            }
            Ok(value)
        };
        let sandbox_repo = repo("PLY_WALK_SANDBOX_REPO", SANDBOX_NAME)?;
        let team_repo = repo("PLY_WALK_TEAM_REPO", TEAM_NAME)?;
        Ok(Self { owner_login, owner_id, member_login, member_id, sandbox_repo, team_repo })
    }

    /// The login and account number of the owner.
    pub fn owner(&self) -> (&str, &str) {
        (&self.owner_login, &self.owner_id)
    }

    /// The second person of a team walk, and the only account that may accept
    /// an invitation: its login and account number.
    pub fn member(&self) -> (&str, &str) {
        (&self.member_login, &self.member_id)
    }

    pub fn sandbox_repo(&self) -> &str {
        &self.sandbox_repo
    }

    pub fn team_repo(&self) -> &str {
        &self.team_repo
    }
}

fn is_login(value: &str) -> bool {
    value.len() <= 39
        && value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        && !value.starts_with('-')
        && !value.ends_with('-')
}

/// The names the tests use: nobody's, never this computer's.
#[cfg(test)]
pub mod sample {
    use super::WalkIdentity;

    pub const OWNER_LOGIN: &str = "test-owner";
    pub const OWNER_ID: &str = "1000001";
    pub const MEMBER_LOGIN: &str = "test-user";
    pub const MEMBER_ID: &str = "1000002";
    pub const SANDBOX_REPO: &str = "test-owner/plyloft-ci-sandbox";
    pub const TEAM_REPO: &str = "test-owner/plyloft-test-team";

    pub fn var(name: &str) -> Option<String> {
        Some(
            match name {
                "PLY_WALK_OWNER_LOGIN" => OWNER_LOGIN,
                "PLY_WALK_OWNER_ID" => OWNER_ID,
                "PLY_WALK_MEMBER_LOGIN" => MEMBER_LOGIN,
                "PLY_WALK_MEMBER_ID" => MEMBER_ID,
                "PLY_WALK_SANDBOX_REPO" => SANDBOX_REPO,
                "PLY_WALK_TEAM_REPO" => TEAM_REPO,
                _ => return None,
            }
            .to_string(),
        )
    }

    pub fn identity() -> WalkIdentity {
        WalkIdentity::from_vars(var).unwrap()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with(name: &'static str, value: &'static str) -> Result<WalkIdentity, String> {
        WalkIdentity::from_vars(|n| if n == name { Some(value.to_string()) } else { sample::var(n) })
    }

    #[test]
    fn the_names_come_from_the_configuration() {
        let who = sample::identity();
        assert_eq!(who.owner(), (sample::OWNER_LOGIN, sample::OWNER_ID));
        assert_eq!(who.member(), (sample::MEMBER_LOGIN, sample::MEMBER_ID));
        assert_eq!((who.sandbox_repo(), who.team_repo()), (sample::SANDBOX_REPO, sample::TEAM_REPO));
    }

    #[test]
    fn a_missing_value_is_an_error_that_names_it() {
        for name in [
            "PLY_WALK_OWNER_LOGIN", "PLY_WALK_OWNER_ID", "PLY_WALK_MEMBER_LOGIN",
            "PLY_WALK_MEMBER_ID", "PLY_WALK_SANDBOX_REPO", "PLY_WALK_TEAM_REPO",
        ] {
            let why = with(name, "").unwrap_err();
            assert!(why.starts_with(name) && why.contains("walk.env"), "{why}");
        }
        assert!(WalkIdentity::from_vars(|_| None).unwrap_err().contains("PLY_WALK_OWNER_LOGIN"));
    }

    #[test]
    fn only_the_two_walk_repositories_of_the_test_owner_are_accepted() {
        for repo in [
            "test-owner/another-repo", "someone/plyloft-ci-sandbox", "test-owner/plyloft-test-team",
            "test-owner/plyloft-ci-sandbox/..", "test-owner/plyloft-ci-sandbox?x=1", "plyloft-ci-sandbox",
        ] {
            let why = with("PLY_WALK_SANDBOX_REPO", repo).unwrap_err();
            assert!(why.contains("only one a walk may use"), "{repo}: {why}");
        }
        assert!(with("PLY_WALK_TEAM_REPO", sample::SANDBOX_REPO).is_err());
        assert!(with("PLY_WALK_OWNER_LOGIN", "someone").is_err(), "the repositories are the owner's");
    }

    #[test]
    fn a_malformed_or_repeated_account_is_refused() {
        assert!(with("PLY_WALK_OWNER_LOGIN", "your-owner-login").unwrap_err().contains("placeholder"));
        assert!(with("PLY_WALK_MEMBER_LOGIN", "your-member-login").unwrap_err().contains("placeholder"));
        for login in ["a b", "../x", "-a", "a/b"] {
            assert!(with("PLY_WALK_MEMBER_LOGIN", login).unwrap_err().contains("not a GitHub login"), "{login}");
        }
        for id in ["x", "-1", "012", "1 2"] {
            assert!(with("PLY_WALK_MEMBER_ID", id).unwrap_err().contains("account's number"), "{id}");
        }
        assert!(with("PLY_WALK_MEMBER_LOGIN", "Test-Owner").unwrap_err().contains("same account"));
        assert!(with("PLY_WALK_MEMBER_ID", sample::OWNER_ID).unwrap_err().contains("same account"));
    }
}
