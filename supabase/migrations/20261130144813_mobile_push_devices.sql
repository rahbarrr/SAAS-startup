-- Each Expo token routes to one active account/workspace on the installation.
create table public.mobile_push_devices (
  expo_token text primary key check (
    length(expo_token) <= 256 and expo_token ~ '^(ExpoPushToken|ExponentPushToken)\[[A-Za-z0-9_-]+\]$'
  ),
  organization_id uuid not null,
  user_id uuid not null,
  registered_at timestamptz not null default now(),
  foreign key (organization_id, user_id)
    references public.organization_members (organization_id, user_id) on delete cascade
);
create index mobile_push_devices_recipient_idx
  on public.mobile_push_devices (organization_id, user_id);

alter table public.mobile_push_devices enable row level security;
revoke all on public.mobile_push_devices from public, anon, authenticated;
grant select, insert, update, delete on public.mobile_push_devices to service_role;
