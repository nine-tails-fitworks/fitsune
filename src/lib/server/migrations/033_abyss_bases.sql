-- Mutated modules nobody knows the values of now count like the module they may have been. Their fits get new values, as after
-- new game data: no build has this number.
update library_fit set build = 0 where mutated;
