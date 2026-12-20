# Demo guide by user role

**Purpose:** a walkthrough for each of the seven accounts, showing what that role sees and can do.
**Use a test copy of the app, not the live data,** for any demo that changes something. Each step below is safe to show on the live app, except the steps marked *(changes data)*.

Sign in with the account for the role (ask the Admin for the password; passwords are not written here). Switch between accounts only on a test copy, or sign out and sign in again.

Each role's dashboard opens with the **At a glance** panel (counts by area) and the **Your to-do** list. The guided tour (▶ Tour) appears the first time each account signs in.

---

## 1. Admin
**Account:** `admin` · **Area:** all fields and all queues
**Can:** everything, including adding and editing users and roles. Sees full PAN, Aadhaar and bank values (logged each time).

**Demo steps (about 5 minutes)**
1. Dashboard: point out **At a glance** (doctors, open items, approvals waiting) and the area table.
2. **Users**: show the role table ("Roles — what each can do") and one user's **Edit** dialog. Close without saving.
3. **Approvals**: show the pending list. Admin cannot approve their own requests.
4. **Change Log**: show that every change is recorded with user and reason.
5. Doctor Master → any doctor → ID card: press **Show full values**, enter a reason, show that it is logged. *(reveals sensitive data; use a test doctor)*

---

## 2. Finance Controller
**Account:** `fin.controller` · **Area:** all fields · **Queue:** Finance items
**Can:** approve bank, rate, LOA, status and import changes (checker). Full values visible.
**Cannot:** approve changes they raised themselves.

**Demo steps**
1. Dashboard: **Finance** row in the area table; open Finance items from the LOA and registration list.
2. **Approvals**: show a pending bank or LOA change from a Preparer. Show the old and new value side by side.
3. Approve one with a comment. *(changes data; use a test copy)*
4. **Monthly Status**: show the month-wise status and the rule that LIVE without a valid LOA needs approval.
5. Phone photos: show that a phone photo waits in the approval queue, and that approving files it to the doctor. *(changes data)*

---

## 3. Preparer (maker)
**Account:** `preparer.1` · **Area:** all fields · **Queue:** Finance items
**Can:** maintain the master, upload documents, set month-wise status. Full values visible.
**Cannot:** approve. Their changes wait for a checker.

**Demo steps**
1. **Doctor Master**: open a doctor, edit a field (for example, a remark). Show that the change becomes a request in Approvals, not a direct change. *(changes data)*
2. **Documents**: upload a PAN photo. Show the **Read the PAN from the card** option and the approval request it creates. *(changes data)*
3. **Monthly Status**: set a month's status for a doctor.
4. **Change Log**: show the entries for these actions.

---

## 4. Medical Head
**Account:** `medical.head` · **Area:** medical fields (MMC, qualification, indemnity) · **Queue:** Medical items
**Can:** edit and upload medical documents, resolve medical non-compliance. Masked values only.
**Cannot:** approve changes, see full PAN, Aadhaar or bank values.

**Demo steps**
1. Dashboard: the **Medical Head** row and the MMC and indemnity items in the to-do list.
2. **Non-compliance**: filter to medical items. Open one (for example, MMC registration missing) and upload the document.
3. **Doctor Master**: show that bank and PAN fields are masked for this role.
4. **Legal Compliance**: show the medical items that need action.

---

## 5. HR Head
**Account:** `hr.head` · **Area:** HR fields (empanelment, resume, PAN copy, contact details) · **Queue:** HR items
**Can:** edit HR fields, upload HR documents, resolve HR non-compliance. Full values visible.
**Cannot:** approve changes.

**Demo steps**
1. Dashboard: the **HR Head** row and the "PAN card not available" items.
2. **Contact Verification**: show how a doctor's contact details are checked.
3. **Doctor Master**: open a doctor with no CV on file. Upload a resume.
4. **Non-compliance**: filter to HR items and resolve one.

---

## 6. Data Entry Operator
**Account:** `dataentry.1` · **Area:** all fields · **Queue:** all
**Can:** add documents and fix missing or wrong fields. Their changes wait for a checker.
**Cannot:** approve, resolve non-compliance, or see full sensitive values.

**Demo steps**
1. **Doctor Master**: find a doctor with a missing field and fill it in. Show the approval request. *(changes data)*
2. **Templates & Upload**: show the upload templates.
3. **Documents**: upload a document and show it in the doctor's folder.

---

## 7. Viewer (management)
**Account:** `mgmt.view` · **Area:** read only · **Queue:** none
**Can:** view everything except sensitive values. No edits, no approvals.

**Demo steps**
1. Dashboard: **At a glance** and the area table. Point out that there is no to-do list for this role.
2. **Monthly Status** and **LOA Tracker**: read-only views.
3. **Doctor Master**: open a doctor. Check that no edit is offered and that sensitive values are masked.
4. **Audit / Change Log**: read-only view of the trail.

---

## Notes for the presenter
- Accounts and their permissions were confirmed in the app on 20-Dec-2026. Check them again before a demo, since the Admin can change them.
- Demo steps marked *(changes data)* must run on a test copy.
- The phone photo steps show the rule, not a phone screen. The phone screen is not built yet.
