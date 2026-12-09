-- 043_SPLIT_BILL_ITEM_SHARE_MODE.SQL
-- Per-item "share" distribution mode, kept separate from qty assignments.
-- qty mode (default): assignments in split_bill_item_assignments decide how
-- many units each participant takes.
-- share mode: the item is consumed together by the participants listed in
-- split_bill_item_share_participants; total qty is shared among them.

alter table public.split_bill_items
  add column if not exists distribution_mode text not null default 'qty';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'split_bill_items_distribution_mode_check'
  ) then
    alter table public.split_bill_items
      add constraint split_bill_items_distribution_mode_check
      check (distribution_mode in ('qty', 'share'));
  end if;
end $$;

create table if not exists public.split_bill_item_share_participants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    item_id UUID NOT NULL REFERENCES public.split_bill_items(id) ON DELETE CASCADE,
    participant_id UUID NOT NULL REFERENCES public.split_bill_participants(id) ON DELETE CASCADE,
    split_bill_id UUID NOT NULL REFERENCES public.split_bills(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT split_bill_item_share_participants_unique UNIQUE (item_id, participant_id)
);

create index if not exists idx_split_bill_share_participants_item_id ON public.split_bill_item_share_participants(item_id);
create index if not exists idx_split_bill_share_participants_participant_id ON public.split_bill_item_share_participants(participant_id);
create index if not exists idx_split_bill_share_participants_split_bill_id ON public.split_bill_item_share_participants(split_bill_id);
create index if not exists idx_split_bill_share_participants_user_id ON public.split_bill_item_share_participants(user_id);

alter table public.split_bill_item_share_participants enable row level security;

drop policy if exists "Users can manage own split bill share participants" on public.split_bill_item_share_participants;
create policy "Users can manage own split bill share participants"
    on public.split_bill_item_share_participants for all to authenticated
    using (
        auth.uid() = user_id
        and exists (select 1 from public.split_bills sb where sb.id = split_bill_id and sb.user_id = auth.uid())
        and exists (select 1 from public.split_bill_items i where i.id = item_id and i.split_bill_id = split_bill_id and i.user_id = auth.uid())
        and exists (select 1 from public.split_bill_participants p where p.id = participant_id and p.split_bill_id = split_bill_id and p.user_id = auth.uid())
    )
    with check (
        auth.uid() = user_id
        and exists (select 1 from public.split_bills sb where sb.id = split_bill_id and sb.user_id = auth.uid())
        and exists (select 1 from public.split_bill_items i where i.id = item_id and i.split_bill_id = split_bill_id and i.user_id = auth.uid())
        and exists (select 1 from public.split_bill_participants p where p.id = participant_id and p.split_bill_id = split_bill_id and p.user_id = auth.uid())
    );
