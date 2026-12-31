-- Allow an explicit, audited unlink without deleting the parent/student relationship row.
-- A final approved/rejected decision can be changed only by moving it to unlinked.
begin;

alter table parent_student_links
  drop constraint if exists parent_student_links_status_check;

alter table parent_student_links
  add constraint parent_student_links_status_check
  check (status in ('pending', 'approved', 'rejected', 'unlinked'));

commit;
