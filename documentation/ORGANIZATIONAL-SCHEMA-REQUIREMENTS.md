# Arsi University Organizational Schema Requirements

**Status:** Organizational names and parent relationships in the hierarchy below are confirmed by the project owner based on university confirmation. The database design and migration are proposals only; no schema change is approved by this document.

**Scope:** Static review of the canonical application (`backend/server.js` and mounted routes), frontend dependencies, and `database/schema.sql`. No database connection or SQL execution was used. `backend/.env` was not accessed.

**Information source:** University organizational information supplied and confirmed by the project owner. The supplied names are preserved verbatim. This document does not claim that the project independently verified university records or official unit IDs.

## Confirmed hierarchy

The hierarchy contains Arsi University, five colleges, two schools, 40 departments, and one known program entry. School of Law is directly under the University. School of Medicine is under the College of Health Sciences. The five Health Sciences departments listed below report directly to that College, not through the School of Medicine.

### University

- Arsi University

### College of Business and Economics â€” 9 departments

- International Trade and Investment Management
- Hospitality and Tourism Management
- Management
- Accounting and Finance
- Economics
- Banking and Finance
- Computer Science
- Information Technology
- Information System

### College of Health Sciences â€” 5 departments and 1 school

Departments reporting directly to the College:

- Department of Public Health
- Department of Nursing
- Department of Anesthesia
- Department of Medical Laboratory
- Department of Pharmacy

School under the College:

- School of Medicine

No departments have been supplied as reporting through the School of Medicine.

### College of Social Sciences and Humanities â€” 7 departments

- Sociology and Social Work
- Afaan Oromoo and Literature
- English Language and Literature
- Gadaa and Oromoo Folklore
- History and Heritage Management
- Geography and Environmental Studies
- Civic and Ethical Studies

### College of Education and Behavioral Sciences â€” 5 departments

- Curriculum Studies and Teachers' Professional Development
- Educational Planning and Management
- Adult Education and Community Development
- Early Childhood Care and Education
- Psychology

Program (not a department):

- Postgraduate Diploma in Teaching

The program's classification as academic or professional, and any department-level ownership, have not been supplied. The confirmed owner is the College of Education and Behavioral Sciences.

### College of Agriculture and Environmental Sciences â€” 11 departments

- Rural Development and Agricultural Extension
- Business and Value Chain Management
- Food Science and Postharvest Technology
- Natural Resource Management
- Soil Resource and Water Management
- Agricultural Economics
- Veterinary Science
- Plant Science
- Horticulture
- Animal Science
- Forestry

### School of Law â€” 3 departments

School of Law reports directly to Arsi University.

- Law
- International and Comparative Law
- Commercial and Business Law

### Counts and hierarchy diagram

Department count: 9 + 5 + 7 + 5 + 11 + 3 = **40**. The two schools and the Postgraduate Diploma in Teaching are not included in that count.

```mermaid
flowchart TD
    AU[Arsi University]
    CBE[College of Business and Economics]
    CHS[College of Health Sciences]
    CSSH[College of Social Sciences and Humanities]
    CEBS[College of Education and Behavioral Sciences]
    CAES[College of Agriculture and Environmental Sciences]
    SOL[School of Law]
    SOM[School of Medicine]
    AU --> CBE
    AU --> CHS
    AU --> CSSH
    AU --> CEBS
    AU --> CAES
    AU --> SOL
    CHS --> SOM
    CBE --> CBE_D[9 departments listed above]
    CHS --> CHS_D[5 departments listed above]
    CSSH --> CSSH_D[7 departments listed above]
    CEBS --> CEBS_D[5 departments listed above]
    CEBS --> PGD[Program: Postgraduate Diploma in Teaching]
    CAES --> CAES_D[11 departments listed above]
    SOL --> SOL_D[3 departments listed above]
```

College parentage under Arsi University follows the confirmed college hierarchy supplied for this project. For database implementation, the university should still provide or approve stable identifiers and any formal naming/recordkeeping rules.

## Implemented database design and application behavior

The approved design is implemented in `database/schema.sql`, the shared `database/organizational-seed.json` mapping, `database/organizational-seed.sql`, and `backend/migrations/addOrganizationalHierarchy.js`.

- `organizational_units` represents the University, five Colleges, School of Law, and School of Medicine. Stable IDs are project-owned internal identifiers, not official university IDs.
- `departments` retains its existing identifiers and fields and includes `unit_id` and `subunit_type`. The seed contains exactly the 40 approved departments and their confirmed parents. School of Medicine has no assigned departments.
- `programs` stores Postgraduate Diploma in Teaching separately under the College of Education and Behavioral Sciences. Its category remains `NULL` until officially confirmed.
- Employee-to-department and employee-to-position keys are preserved.
- The dashboard returns distinct Direct Employees and descendant-inclusive Total Employees. The University total includes its descendants; distinct counting prevents double-counting within a unit total. Parent and child totals overlap by design.

The owner reports that the organizational migration and fresh-install tests passed on MariaDB 10.4.32 in an isolated synthetic environment. No database was accessed during this documentation review.

## Migration safety

The migration maps existing department rows by exact approved names. It requires the complete 40-row catalogue, rejects duplicate/missing/unexpected names and conflicting parents, and never creates replacement department rows. It records and checks employee/position identifiers and relationships, checks for orphans, and verifies the target database name against explicit opt-in/confirmation settings. It refuses `employee_records_db` and does not load `.env`. It does not automatically drop or reset tables. MariaDB DDL may implicitly commit; on failure, inspect the target schema manually before retrying.

## Remaining operational risks

The design does not establish official university ID values; the seed IDs are explicitly internal project identifiers. The classification of Postgraduate Diploma in Teaching remains unconfirmed. Production deployment, managed-host compatibility, live email delivery, backup/restore, and a production security review remain outstanding. Query examples in [Organizational Migration Verification](ORGANIZATIONAL-MIGRATION-VERIFICATION.md) are verification aids and must only be used on a separately authorized synthetic database.