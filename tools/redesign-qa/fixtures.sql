-- Apply only to the disposable FieldTrack QA stack after supabase/seed.sql.
BEGIN;

-- The base seed defines identities for foreign keys. Initialize only the four
-- local login rows so GoTrue can look them up and set passwords via its API.
UPDATE auth.users
SET instance_id = '00000000-0000-0000-0000-000000000000',
    created_at = coalesce(created_at, now()),    updated_at = coalesce(updated_at, now()),    aud = 'authenticated',
    role = 'authenticated',
    confirmation_token = '',
    recovery_token = '',
    email_change_token_new = '',
    email_change = '',
    raw_app_meta_data = '{"provider":"email","providers":["email"]}'::jsonb
WHERE email IN ('alice.admin@acme.local', 'marcus.manager@acme.local',
                'fiona.field@acme.local', 'brenda.manager@beta.local')
  AND (instance_id IS NULL OR created_at IS NULL);

INSERT INTO public.trips (id, organization_id, owner_user_id, title, start_date, end_date, purpose, status)
VALUES ('50000000-0000-4000-8000-000000000005', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        '10000000-0000-4000-8000-000000000005', 'Beta Austin shelf survey',
        CURRENT_DATE, CURRENT_DATE + 1, 'Verify Austin grocery shelf assortment', 'draft')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.trip_stops (id, organization_id, trip_id, store_id, sequence_number, planned_at, status)
VALUES ('60000000-0000-4000-8000-000000000005', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        '50000000-0000-4000-8000-000000000005', '40000000-0000-4000-8000-000000000003',
        1, now(), 'planned')
ON CONFLICT (id) DO NOTHING;

COMMIT;
