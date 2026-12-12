# Scrum process for Island Homes

This document is a lightweight starting point for using Scrum on Island Homes. The team should agree on the Sprint length, assigned accountabilities, and Definition of Done before using it. It does not claim that any Sprints or Scrum events have already taken place.

## Accountabilities

Scrum accountabilities are responsibilities, not job titles. Record the people filling them with the team:

| Accountability | Name |
| --- | --- |
| Product Owner | To be agreed |
| Scrum Master | To be agreed |
| Developers | To be agreed |

- The Product Owner orders the Product Backlog to maximize product value.
- The Scrum Master helps the team understand and use Scrum effectively.
- Developers create a usable, verified Increment each Sprint.

## Artifacts and commitments

- **Product Backlog:** the ordered, evolving list of work in [product-backlog.md](./product-backlog.md). Its commitment is the Product Goal.
- **Sprint Backlog:** the Sprint Goal, selected Product Backlog items, and the Developers' plan to deliver them. Its commitment is the Sprint Goal.
- **Increment:** the usable result of completed work that meets the Definition of Done. Its commitment is the Definition of Done.

## Events

Agree on a consistent Sprint length and schedule. Each Sprint includes:

1. **Sprint Planning:** agree why the Sprint is valuable, what can be completed, and how the work will be done.
2. **Daily Scrum:** Developers inspect progress toward the Sprint Goal and adapt their plan.
3. **Sprint Review:** inspect the Increment with stakeholders, discuss outcomes and changes, and adapt the Product Backlog.
4. **Sprint Retrospective:** identify improvements to quality and effectiveness and choose actionable improvements for the next Sprint.

## Proposed Definition of Done

The team should review and agree to this checklist. A backlog item is Done only when:

- Its acceptance criteria are met.
- Relevant tests pass, and the frontend build succeeds when affected.
- Changes have been reviewed and integrated into the team's shared branch.
- Security, privacy, and keyboard-accessibility impacts have been considered and addressed.
- Related documentation is updated.
- There are no known blocking defects in the changed workflow.

## Sprint record template

Copy this section once per Sprint. Fill it in during and after the events; do not backfill estimates, outcomes, or decisions that the team did not record.

### Sprint [number or name]

- **Dates:** [start] to [end]
- **Sprint Goal:** [why this Sprint is valuable]
- **Participants:** [team and stakeholders]

#### Sprint plan

| Selected story | Tasks / plan | Owner(s) | Estimate (if used) |
| --- | --- | --- | --- |
| [Story ID and title] | [Work needed to meet acceptance criteria] | [Name] | [Estimate or N/A] |

#### Sprint Review

- **Completed and demonstrated:** [items that meet the Definition of Done]
- **Not completed:** [items and remaining work]
- **Stakeholder feedback:** [feedback]
- **Product Backlog updates:** [changes and rationale]

#### Sprint Retrospective

- **What went well:** [observations]
- **What was difficult:** [observations]
- **Improvement action:** [specific action]
- **Owner and check-in:** [name and next review]
