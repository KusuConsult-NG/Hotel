-- Tenant isolation: managers and receptionists must belong to one existing property.
-- Earlier versions let such an account be created without a property, and it was then
-- treated as having access to every property. Deactivate any such account; a super
-- admin can recreate it with a property.
UPDATE users SET is_active = 0
 WHERE role != 'super_admin'
   AND (property_id IS NULL OR property_id NOT IN (SELECT id FROM properties));
