-- v65 tests: only a Fish admin deletes a customer; a customer used in a
-- document cannot be deleted; sales still add and edit customers. Run through
-- run.sh after p24 (BK-1 is booked there).
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v65.sql
\ir ../../migration_v65.sql
RESET client_min_messages;

SELECT t_ok('V65 customers_write is gone and delete is admin only',
  NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.customers'::regclass AND polname = 'customers_write')
  AND (SELECT polcmd FROM pg_policy WHERE polrelid = 'public.customers'::regclass AND polname = 'customers_delete') = 'd');

SET ROLE authenticated;
SELECT t_as('sales');
INSERT INTO customers (company_id, code, name) VALUES (:NSL, 'DEL-1', 'ลบได้');
SELECT t_ok('V65 sales still add a customer', EXISTS (SELECT 1 FROM customers WHERE code = 'DEL-1'));
UPDATE customers SET name = 'ลบได้ (แก้)' WHERE code = 'DEL-1';
SELECT t_ok('V65 sales still edit a customer', EXISTS (SELECT 1 FROM customers WHERE code = 'DEL-1' AND name = 'ลบได้ (แก้)'));
INSERT INTO fish_customer_sites (company_id, customer_id, name)
  SELECT :NSL, id, 'สาขาลบ' FROM customers WHERE code = 'DEL-1';

-- RLS hides the row from a DELETE it does not allow: no error, nothing gone.
DELETE FROM customers WHERE code = 'DEL-1';
SELECT t_ok('V65 sales cannot delete a customer', EXISTS (SELECT 1 FROM customers WHERE code = 'DEL-1'));
SELECT t_as('executive');
DELETE FROM customers WHERE code = 'DEL-1';
SELECT t_ok('V65 executive cannot delete a customer', EXISTS (SELECT 1 FROM customers WHERE code = 'DEL-1'));

SELECT t_as('admin');
SELECT t_err('V65 admin cannot delete a customer a booking names',
  'DELETE FROM customers WHERE code = ''BK-1''', 'foreign key');
DELETE FROM customers WHERE code = 'DEL-1';
SELECT t_ok('V65 admin deletes an unused customer', NOT EXISTS (SELECT 1 FROM customers WHERE code = 'DEL-1'));
RESET ROLE;
SELECT t_ok('V65 its sites go with it', NOT EXISTS (SELECT 1 FROM fish_customer_sites WHERE name = 'สาขาลบ'));
SELECT t_ok('V65 BK-1 is still there', EXISTS (SELECT 1 FROM customers WHERE code = 'BK-1'));
