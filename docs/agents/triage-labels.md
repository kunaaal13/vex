# Triage labels

These are the canonical roles used by `triage`, `to-spec`, and `to-tickets`. The label string is the same as the role name; there are no overrides.

Category roles (exactly one per triaged issue):

| Label         | Meaning                     |
| ------------- | --------------------------- |
| `bug`         | Something is broken.        |
| `enhancement` | New feature or improvement. |

State roles (exactly one per triaged issue):

| Label             | Meaning                                                   |
| ----------------- | --------------------------------------------------------- |
| `needs-triage`    | Maintainer needs to evaluate.                             |
| `needs-info`      | Waiting on the reporter for detail.                       |
| `ready-for-agent` | Fully specified; an agent can pick it up.                 |
| `ready-for-human` | Needs human judgment, external access, or manual testing. |
| `wontfix`         | Will not be actioned.                                     |

`to-spec` and `to-tickets` apply `ready-for-agent` directly and do not run the full triage machine.

Four labels already exist on the remote: `bug`, `enhancement`, `wontfix`, and `ready-for-agent`. The three missing state labels are `needs-triage`, `needs-info`, and `ready-for-human`; create only those in `kunaaal13/vex` before the first `triage` run.
