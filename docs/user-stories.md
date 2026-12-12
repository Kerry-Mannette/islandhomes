# Island Homes user stories

These stories describe the core workflows supported by the application. Acceptance criteria are written from the user's perspective.

## Prospective renter

### US-01: Find an available rental

As a prospective renter, I want to search and filter available rentals by location, region, property type, bedrooms, and rent, so that I can find homes that fit my needs.

**Acceptance criteria**

- Search results include only active properties with vacant or available units.
- Selected filters are applied to the results.
- If no homes match, the page explains that no results were found.

### US-02: Review a rental

As a prospective renter, I want to view a rental's details, so that I can decide whether to apply.

**Acceptance criteria**

- A listing shows the available unit's rent, bedrooms, and bathrooms.
- Listing details include the associated property's address and description when provided.

### US-03: Create an account

As a prospective renter, I want to create an account and sign in, so that I can apply for rentals and manage my tenancy.

**Acceptance criteria**

- A new registration creates a tenant account.
- The user can sign in and access tenant features after registration.

## Tenant

### US-04: Apply for a rental

As a tenant, I want to submit an application for an available rental, so that the property manager can consider me.

**Acceptance criteria**

- The application is associated with the selected rental and signed-in tenant.
- The tenant can view their applications and current application statuses.
- The tenant can withdraw an application that is still eligible for withdrawal.

### US-05: Review tenancy and rent records

As a tenant, I want to review my lease and payment records, so that I can keep track of my rental obligations.

**Acceptance criteria**

- The tenant can view their current lease details when they have an active lease.
- The tenant can view their payment history and outstanding balance.

### US-06: Request maintenance

As a tenant, I want to submit a maintenance request and see its status, so that I know the property team has received it and can follow its progress.

**Acceptance criteria**

- A submitted request is associated with the tenant's tenancy.
- The tenant can view their requests and their current statuses.

## Property manager

### US-07: Manage properties and available units

As a property manager, I want to manage my assigned properties and their units, so that rental information and availability stay current.

**Acceptance criteria**

- The manager can create and update properties assigned to them.
- The manager can add units and update unit details and availability.
- Public listings reflect active properties and vacant or available units.

### US-08: Process rental applications

As a property manager, I want to review applications and update their statuses, so that applicants can be processed consistently.

**Acceptance criteria**

- The manager can view applications for properties they manage.
- The manager can update an application's status.

### US-09: Manage leases, payments, and maintenance

As a property manager, I want to manage leases, payment records, and maintenance requests, so that I can support tenants throughout their tenancy.

**Acceptance criteria**

- The manager can create and update lease records for properties they manage.
- The manager can record and update payment statuses without deleting payment history.
- The manager can update maintenance request statuses.

## Administrator

### US-10: Manage users and property assignments

As an administrator, I want to manage user accounts and assign properties to active property managers, so that access and responsibilities are properly controlled.

**Acceptance criteria**

- The administrator can view and manage user accounts.
- The administrator can assign properties to active property managers.
- Property managers remain limited to properties assigned to them.
