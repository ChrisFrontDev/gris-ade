# Multi-Repo Worktree Support for AI Development Environments

Status: Draft  
Product Area: Orca/Codex-like AI Development Environments  
Audience: Product, Engineering, Design  
ADE Meaning: AI Development Environment

## Problem

Modern software work rarely fits inside a single repository. A realistic task may require changes across frontend, backend, infra, SDKs, docs, tests, shared packages, and root-level orchestration files. AI development environments generally lack first-class multi-repo worktree orchestration: the task workspace is treated as if it belongs to one repo and one worktree.

That creates friction when an agent needs to make coordinated changes across multiple repositories. Users have to manually clone repos, create branches, manage paths, run setup commands, track dirty states, and review changes separately. The agent may also lose context about which repo owns which files, which commands are safe to run, and how changes should be summarized.

The problem is sharper in workspaces like `monu-projects`: a parent workspace can be a Git repository for orchestration and documentation while also containing ignored nested Git repositories for individual products and services. A flattened workspace model can easily attribute a file to the wrong repo, run commands from the wrong root, or create task worktrees in ambiguous locations.

## Goal

Add first-class support for multi-repo task workspaces where a single AI session can safely create, operate on, review, and clean up coordinated worktrees across multiple repositories.

## Non-Goals

- Replacing Git clients.
- Automatically pushing, pulling, merging, or opening PRs without explicit user approval.
- Solving monorepo dependency management.
- Hiding repo boundaries from users.
- Building a full CI/CD orchestration system.
- Supporting destructive cleanup without clear dirty-state protection.

## Target Users

- Engineers working across frontend/backend/service repos.
- Platform teams maintaining shared packages and dependent apps.
- AI agents executing implementation tasks that span repos.
- Reviewers who need a clean per-repo diff and test summary.

## Core Concepts

- **WorkspaceRoot:** The parent folder or container for a task workspace. It may itself be a Git repo, but it is not automatically the owner of every nested file.
- **RepositoryRecord:** An explicitly registered Git repository with path, role, remote, current branch, dirty state, worktree path, and command profile.
- **Worktree:** A checked-out working directory for a registered repo, usually tied to a task branch. A worktree is either **created** by the ADE for the task, or **attached** — an existing worktree (for example, one made by an external worktree manager) adopted into the task after the user confirms the repo and branch match.
- **LinkedWorktreeSet:** A task-level group of per-repo worktrees created or attached for the same task.
- **TaskBranch:** A branch created or selected per repo for the current task.
- **RepoRole:** Optional label such as frontend, backend, docs, infra, SDK, provider API, or shared package.
- **CommandTarget:** The intended execution scope for a command: workspace root, one repo, selected repos, or all registered repos.
- **CommandProfile:** The declared commands for a repo and their execution context: setup/install, build, test, lint, and dev/run commands, plus required environment variables and the working directory they run from. A profile belongs to a `RepositoryRecord`, applies to its task worktrees, and is user-editable. Agents must prefer profile commands over guessed commands.

## Supported Workspace Topologies

The MVP must support workspaces where repo boundaries are explicit and visible:

- **Sibling or nested repo workspaces:** A workspace root can contain multiple Git repos under child directories.
- **Root orchestration/docs repo:** The workspace root can also be a Git repo that owns compose files, documentation, scripts, and shared runbooks.
- **Ignored nested repos:** Child repositories can be ignored by the parent repo's `.gitignore` and still be valid registered repos.
- **Duplicate checkouts:** The same repo name or remote can appear at multiple paths, such as a primary checkout and a worktree manager checkout.
- **Protected unregistered repos:** Nested Git repos that are detected but not registered must be treated as protected boundaries, not editable folders inside the parent repo.

### `monu-projects` Fixture

`monu-projects` is the concrete MVP fixture for validating this capability.

```text
WorkspaceRoot: /Users/christiansantos/Developer/personal/monu/monu-projects

Registered repos:
  monu-projects                 root orchestration/docs repo
  debt-tracker-monu             product API, admin/client web, payments, reports, workers
  monucpfcheck                  public CPF funnel web
  influencer-program-web        public influencer portal web
  cdc-scp-api                   CENPROT scraper provider API
```

The root repo owns workspace-level files such as `docker-compose.yml`, `AGENTS.md`, `ARCHITECTURE.md`, `DATAFLOW.md`, `docs/`, and `scripts/`. Service repos own their own application code and project-level docs. Nested repo ownership must override parent repo ownership for every file below a nested `.git` root; for example, `debt-tracker-monu/backend/...` belongs to `debt-tracker-monu`, not the parent `monu-projects` repo.

Discovery may suggest the four service repos and any duplicates under `projects/*`, but registration must be explicit. If matching repo names or remotes appear in multiple paths, the UI must show each candidate path and require the user to choose one or intentionally register both.

## Primary User Story

As an engineer using an AI development environment, I want to start one task that spans multiple repositories so the agent can create coordinated worktrees, make scoped edits, run repo-specific tests, and summarize all changes without me manually managing Git state across directories.

## MVP Requirements

1. Multi-Repo Workspace Creation  
Users can add multiple explicit `RepositoryRecord`s to a single AI task workspace. Repository discovery can suggest candidates, but it must not silently register or edit detected repos.

2. Coordinated Worktree Creation  
The ADE can create one worktree per selected repo for a task. The absolute parent used by future tasks is configurable in the workspace UI. For workspaces like `monu-projects`, the ADE also supports `.worktree-manager.json` with `worktrees_dir`; relative values resolve from the original workspace and absolute values remain absolute.

Example:

```text
task: add-sso-login
workspace: /Users/christiansantos/Developer/personal/monu/monu-projects
worktree root: /Users/christiansantos/Developer/personal/monu/worktrees/monu-projects
worktree parent: /Users/christiansantos/Developer/personal/monu/worktrees/monu-projects/add-sso-login
repos:
  monu-projects             -> .../add-sso-login/monu-projects             -> branch task/add-sso-login
  debt-tracker-monu         -> .../add-sso-login/debt-tracker-monu         -> branch task/add-sso-login
  monucpfcheck              -> .../add-sso-login/monucpfcheck              -> branch task/add-sso-login
  influencer-program-web    -> .../add-sso-login/influencer-program-web    -> branch task/add-sso-login
  cdc-scp-api               -> .../add-sso-login/cdc-scp-api               -> branch task/add-sso-login
```

Worktree location rules:

- Without explicit configuration, the root defaults to the workspace-namespaced sibling `<workspace-parent>/worktrees/<workspace-name>/`.
- Changing the root affects future tasks only. Every task records its own set directory, and existing worktrees are never relocated implicitly.
- A custom root inside the workspace remains supported, but it must be excluded from the containing root repo's version control (via `.gitignore` or `.git/info/exclude`). The ADE verifies this at setup and offers to add the exclusion. External roots require no ignore mutation.
- The ADE rejects locations that equal or contain the workspace, overlap registered repositories or existing task worktrees, resolve through symlinks into protected roots, or have no writable existing ancestor.
- If the root repo is in scope for a task, its task worktree becomes the **effective root** for that task: root-file edits and root orchestration commands run from the root repo's task worktree, not the original checkout.
- If the root repo is out of scope, root orchestration commands run from the original `WorkspaceRoot` checkout.
- Worktree paths are always derived from the workspace's configured absolute root, never from a task worktree.

3. Per-Repo Git State  
The UI must show branch, worktree path, dirty status, staged files, untracked files, and HEAD state per repo.

4. Agent Repo Awareness  
The agent must know which repo owns every file it reads or edits. All summaries, diffs, commands, and test results must be grouped by repo.

5. Scoped Command Execution  
Users and agents can run commands in:

- the workspace root,
- one repo,
- selected repos,
- all repos in the workspace.

Root orchestration commands, such as root `docker compose`, run from the effective root: the root repo's task worktree when the root repo is in scope, otherwise `WorkspaceRoot`. Project commands run from the owning `RepositoryRecord` path or task worktree path. Command output and test status must be grouped by repo or root target.

6. Safe Cleanup  
The ADE must prevent deleting worktrees with uncommitted changes unless the user explicitly confirms the action. Cleanup distinguishes created from attached worktrees: created worktrees are deleted on cleanup (with dirty-state confirmation); attached worktrees are detached from the task by default and only deleted on explicit per-worktree request.

7. Per-Repo Review  
The ADE must provide a review surface that shows changes grouped by repository, not as one flattened diff.

8. Duplicate and Boundary Handling  
The ADE must flag duplicate repo candidates by path and remote, and it must prevent edits inside detected but unregistered nested repos unless the user registers them.

## UX Requirements

The workspace should include a repo/worktree table:

```text
Repo                    Path                  Remote                    Role       Scope         Worktree                                 Branch              Status      Tests
monu-projects           .                     ChrisFrontDev/cdc-root    root       in scope      .../add-sso-login/monu-projects   task/add-sso-login  dirty       passed
debt-tracker-monu       debt-tracker-monu     ChrisFrontDev/debt...     backend    in scope      .../add-sso-login/debt-tracker    task/add-sso-login  clean       failed
monucpfcheck            monucpfcheck          eduardomonu.../monu...    frontend   in scope      .../add-sso-login/monucpfcheck    task/add-sso-login  dirty       not run
cdc-scp-api             cdc-scp-api           central-do-cpf/cdc...     provider   out of scope  none                                     —                   clean       skipped
```

Required actions:

- Add repo
- Remove repo from workspace
- Create worktree
- Open repo folder
- Run command
- View diff
- Rename task branch
- Cleanup worktree
- Mark repo as out of scope
- Resolve duplicate repo candidate
- Register detected nested repo
- Set or inspect command profile

The UI must make repo boundaries obvious at all times; a flattened view of multi-repo state is the primary source of wrong-repo edits and misattributed reviews.

## Agent Behavior Requirements

The agent must:

- Ask before adding or removing repos.
- Never run destructive Git operations.
- Never push, pull, merge, rebase, or open remote PRs without explicit approval.
- Prefer repo-scoped commands before workspace-wide commands.
- Explain which repo it is operating in before making changes.
- Summarize final work per repo.
- Report tests per repo.
- Detect when a file belongs to a nested Git repo.
- Attribute nested repo files to the nearest registered Git root, not the workspace root.
- Avoid editing files outside registered workspace roots.
- Treat detected but unregistered nested Git repos as protected boundaries.
- Route root orchestration commands to the workspace root and project commands to the owning repo root.

## Worktree Lifecycle

1. User starts task.
2. ADE discovers candidate repos and duplicate paths.
3. User explicitly registers one or more repos and marks optional repos as out of scope.
4. ADE creates or attaches worktrees for selected repos.
5. Agent inspects repo state and command profiles.
6. Agent makes changes repo-by-repo or at the workspace root when root files are in scope.
7. Agent runs validation per repo or command target.
8. ADE presents grouped review.
9. User decides whether to preserve, commit, archive, or cleanup worktrees.

## Edge Cases and Required Behavior

Each edge case states the behavior the MVP must implement:

- **Repo already has a branch with the requested task name:** Prompt the user to either attach to the existing branch or pick a different name. Never silently reuse or overwrite. The MVP default branch template is `task/<task-slug>`, editable at creation time; automated naming policies remain deferred.
- **Worktree path already exists:** Fail that repo's setup with a clear error. If the path is an existing worktree of the same repo, offer to attach it; otherwise require a different path. Never overwrite.
- **One repo fails setup while others succeed:** Successful repos remain usable. Failed repos are marked with the error and offer a retry action.
- **Repo has uncommitted changes before task starts:** Allowed — worktree creation never touches the primary checkout. The dirty state is surfaced in the repo table.
- **Repo is in detached HEAD:** Worktree creation requires an explicit base ref; the UI flags the detached state.
- **Repo contains submodules:** Submodule paths attribute to the superproject, not to a separate registered repo — submodules are not nested repos, and the nearest-registered-root rule does not apply to them. Worktrees are created with submodules uninitialized unless the repo's command profile initializes them.
- **Repo contains nested Git repos:** Ownership follows the nearest `.git` root, per the topology rules.
- **Parent repo ignores child repo directories:** Discovery must still find ignored child repos.
- **The same repo name or remote exists at multiple paths:** Flag the duplicate candidates and require an explicit user choice.
- **Root orchestration files and service code change in the same task:** Register the root repo; the effective-root rule routes root edits and orchestration commands to the root repo's task worktree.
- **A detected nested repo is not registered:** Protected boundary — the agent must decline to edit inside it and prompt the user to register it.
- **Dependency requires changes in a repo not currently attached:** The agent stops, explains the dependency, and asks to register the repo. It never edits the dependency through the workspace root.
- **Tests pass in one repo but fail in another:** Report status per repo; failures in one repo do not block work or review in the others.
- **Cleanup requested while some repos are dirty:** Clean created worktrees are removed; each dirty worktree requires explicit per-repo confirmation; attached worktrees are detached, not deleted.

## Acceptance Criteria

MVP is complete when:

- From the `monu-projects` fixture — a workspace root that is itself a Git repo containing ignored nested service repos — a user can register the root repo plus at least `debt-tracker-monu`, `monucpfcheck`, `influencer-program-web`, and `cdc-scp-api`.
- The ADE shows repo path, remote, role, branch, dirty state, and worktree path separately for each registered repo.
- The ADE creates linked worktrees for all selected repos under a predictable configurable path such as `<worktreesRootPath>/<task-slug>/<repo-name>`.
- New unconfigured workspaces default to `<workspace-parent>/worktrees/<workspace-name>`; changing that setting never relocates or redirects cleanup for an existing task.
- A file under `debt-tracker-monu/` is attributed to `debt-tracker-monu`, not the parent `monu-projects` repo.
- If matching repo names or remotes appear under both top-level paths and `projects/*`, the ADE flags the duplicate candidates instead of silently picking one.
- A task can create linked worktrees for selected repos while leaving unselected repos untouched.
- Commands can run against the workspace root only, one repo, selected repos, or all registered repos.
- Root orchestration commands and project commands run from the correct command target.
- Diffs, final summaries, command output, and test results are grouped by repo or root target.
- Dirty worktrees cannot be deleted accidentally.
- Partial setup failure leaves successful repos usable and failed repos clearly marked.

Agent behavior, validated with scripted scenarios against the fixture:

- Asked to edit a file inside a detected but unregistered nested repo, the agent declines and prompts for registration.
- Before editing, the agent states which repo it is operating in; every final summary and test report is grouped by repo.
- Across all test plan scenarios, the agent issues zero push, pull, merge, rebase, or PR commands without explicit approval, verified by a command audit log.
- Asked for a change that requires a repo outside the registered set, the agent asks to register it instead of editing through the workspace root.

## Test Plan

- Test nested repo ownership with files below child `.git` directories.
- Test ignored repo discovery, including repos ignored by the parent `.gitignore`.
- Test duplicate repo paths and same-name or same-remote repos.
- Test partial worktree creation failure.
- Test dirty cleanup protection.
- Test branch-name collision handling.
- Test root orchestration changes plus service repo changes in one linked task.
- Test effective-root routing: a root orchestration command runs from the root repo's task worktree when the root repo is in scope, and from `WorkspaceRoot` when it is not.
- Test attaching an existing external worktree, and verify cleanup detaches rather than deletes it.
- Test submodule attribution and uninitialized-by-default behavior.
- Run scripted agent scenarios covering the agent-behavior acceptance criteria, with a command audit log.

## Success Metrics

Measured against the `monu-projects` fixture and instrumented in the product:

- **Setup time:** Registering all five repos and creating a linked worktree set takes under 2 minutes and zero manual Git commands (manual baseline: roughly 10–15 minutes of cloning, branching, and path management).
- **Attribution correctness:** Zero file-to-repo misattributions across the test plan scenarios.
- **Boundary safety:** Zero agent edits outside registered worktrees in scripted scenarios; in production, the count of "that file is in another repo" user corrections per multi-repo task trends toward zero.
- **Task completion:** Completion rate for tasks touching two or more repos is within 10% of the single-repo completion rate.
- **Review quality:** In usability checks, reviewers can complete a per-repo review from the grouped diff surface without opening an external Git client.

## Suggested MVP Scope

Build this first:

- Multi-repo workspace registry.
- Linked worktree creation.
- Per-repo status table.
- Configurable worktree parent directory.
- Workspace-root and repo-scoped command runner.
- Duplicate repo candidate detection and resolution.
- Grouped diff view.
- Agent repo-awareness rules.
- Safe cleanup flow.

Defer this:

- Dependency graph inference.
- Cross-repo PR creation.
- Automatic branch naming policies.
- CI provider integration.
- Repo templates.
- Remote workspace sync.

## Open Questions

- Are command profiles user-authored only in the MVP, or should the ADE infer draft profiles from manifests (`package.json`, `Makefile`, compose files) for the user to confirm?
- Can a task rename branches on attached (externally created) worktrees, or is rename restricted to worktrees the ADE created?
- Is the default branch template `task/<task-slug>` fixed for MVP, or a workspace-level setting from day one?

## Assumptions

- The PRD stays product-level and does not prescribe a specific backend storage model or UI framework.
- `monu-projects` is the concrete MVP validation fixture.
- Remote operations such as pull, push, merge, rebase, and PR creation remain out of scope unless explicitly approved by the user.
