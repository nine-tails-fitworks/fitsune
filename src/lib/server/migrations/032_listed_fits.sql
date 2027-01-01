-- What the list of the game had when a fit was fetched, as a hash. The stored text does not have all of it, like parts nobody
-- knows. Null for a fit from elsewhere, and until one from before is fetched once more.
alter table fit add origin_listed text;
