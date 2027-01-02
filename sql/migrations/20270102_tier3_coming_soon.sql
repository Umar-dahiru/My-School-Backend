-- Keep Tier 3 unavailable until the owner explicitly opens it for sale.
-- Existing quote/payment snapshots are preserved; only new purchases are blocked.
begin;

update tiers
   set availability_status = 'coming_soon',
       is_available = false,
       updated_at = now()
 where code = 'tier_3'
   and (availability_status <> 'coming_soon' or is_available);

commit;
