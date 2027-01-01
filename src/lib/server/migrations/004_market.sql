-- The sell orders of one type at one station, the same for all visitors. No sellers, and not who asked.
create table market_orders (
  station_id bigint not null,
  type_id bigint not null,
  -- [{price, remain, min}], empty when nobody sells it there
  orders jsonb not null,
  fetched_at timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key (station_id, type_id)
);
