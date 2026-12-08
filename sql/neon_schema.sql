-- Pife Club — Neon PostgreSQL Schema & Authoritative Game Routines
-- Sem login (identificação por nome + player_id/player_secret), tokens apenas por partida,
-- capacidade de 2 a 6 jogadores, início liberado com 2+ jogadores, fila para quem entra
-- durante partida em andamento e expiração automática de salas vazias após 1 minuto.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.lobbies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 3 AND 50),
  host_id uuid,
  capacity integer NOT NULL CHECK (capacity BETWEEN 2 AND 6),
  match_tokens integer NOT NULL DEFAULT 10 CHECK (match_tokens BETWEEN 1 AND 100000),
  loss_penalty integer NOT NULL DEFAULT 1 CHECK (loss_penalty BETWEEN 1 AND 100000),
  win_cards integer NOT NULL CHECK (win_cards IN (9, 10)),
  private boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'playing', 'finished')),
  player_count integer NOT NULL DEFAULT 0 CHECK (player_count >= 0),
  revision integer NOT NULL DEFAULT 0,
  empty_since timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (loss_penalty <= match_tokens)
);

CREATE TABLE IF NOT EXISTS public.lobby_members (
  lobby_id uuid NOT NULL REFERENCES public.lobbies(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  player_name text NOT NULL CHECK (length(trim(player_name)) BETWEEN 2 AND 24),
  player_secret uuid NOT NULL,
  seat integer NOT NULL,
  hand integer[] NOT NULL DEFAULT '{}',
  points integer NOT NULL CHECK (points >= 0),
  eliminated boolean NOT NULL DEFAULT false,
  waiting_next_match boolean NOT NULL DEFAULT false,
  waiting_next_round boolean NOT NULL DEFAULT false,
  abandoned boolean NOT NULL DEFAULT false,
  left_at timestamptz,
  hand_motion jsonb,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (lobby_id, user_id),
  UNIQUE (lobby_id, seat)
);

ALTER TABLE public.lobby_members
  ADD COLUMN IF NOT EXISTS waiting_next_match boolean NOT NULL DEFAULT false;

ALTER TABLE public.lobby_members
  ADD COLUMN IF NOT EXISTS waiting_next_round boolean NOT NULL DEFAULT false;

ALTER TABLE public.lobby_members
  ADD COLUMN IF NOT EXISTS left_at timestamptz;

ALTER TABLE public.lobby_members
  ADD COLUMN IF NOT EXISTS hand_motion jsonb;

ALTER TABLE public.lobby_members
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.game_states (
  lobby_id uuid PRIMARY KEY REFERENCES public.lobbies(id) ON DELETE CASCADE,
  invite text UNIQUE,
  deck integer[] NOT NULL DEFAULT '{}',
  discard integer[] NOT NULL DEFAULT '{}',
  turn_id uuid,
  phase text NOT NULL DEFAULT 'draw' CHECK (phase IN ('initial_draw', 'draw', 'discard', 'round_end')),
  round_number integer NOT NULL DEFAULT 1,
  round_winner_id uuid,
  last_discard_by uuid,
  first_turn_extra_draw boolean NOT NULL DEFAULT false,
  last_drawn_card integer,
  initial_draw_done boolean NOT NULL DEFAULT false,
  initial_starter_id uuid,
  initial_draw_round integer NOT NULL DEFAULT 1,
  initial_draw_participants uuid[] NOT NULL DEFAULT '{}',
  initial_draw_picks jsonb NOT NULL DEFAULT '{}'::jsonb,
  initial_draw_prev_picks jsonb NOT NULL DEFAULT '{}'::jsonb,
  initial_draw_resolved_at timestamptz,
  winner_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  revealed jsonb NOT NULL DEFAULT '[]',
  action_seq bigint NOT NULL DEFAULT 0,
  action_log jsonb NOT NULL DEFAULT '[]'::jsonb
);

ALTER TABLE public.game_states
  ADD COLUMN IF NOT EXISTS last_discard_by uuid;

ALTER TABLE public.game_states
  ADD COLUMN IF NOT EXISTS first_turn_extra_draw boolean NOT NULL DEFAULT false;

ALTER TABLE public.game_states
  ADD COLUMN IF NOT EXISTS last_drawn_card integer;

ALTER TABLE public.game_states
  ADD COLUMN IF NOT EXISTS initial_draw_done boolean NOT NULL DEFAULT false;

ALTER TABLE public.game_states
  ADD COLUMN IF NOT EXISTS initial_starter_id uuid;

ALTER TABLE public.game_states
  ADD COLUMN IF NOT EXISTS initial_draw_round integer NOT NULL DEFAULT 1;

ALTER TABLE public.game_states
  ADD COLUMN IF NOT EXISTS initial_draw_participants uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE public.game_states
  ADD COLUMN IF NOT EXISTS initial_draw_picks jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.game_states
  ADD COLUMN IF NOT EXISTS initial_draw_prev_picks jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.game_states
  ADD COLUMN IF NOT EXISTS initial_draw_resolved_at timestamptz;

ALTER TABLE public.game_states
  ADD COLUMN IF NOT EXISTS action_seq bigint NOT NULL DEFAULT 0;

ALTER TABLE public.game_states
  ADD COLUMN IF NOT EXISTS action_log jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  ALTER TABLE public.game_states DROP CONSTRAINT IF EXISTS game_states_phase_check;
  ALTER TABLE public.game_states
    ADD CONSTRAINT game_states_phase_check
    CHECK (phase IN ('initial_draw', 'draw', 'discard', 'round_end'));
END;
$$;

CREATE INDEX IF NOT EXISTS lobby_members_user_idx ON public.lobby_members(user_id, lobby_id);
CREATE INDEX IF NOT EXISTS lobbies_host_idx ON public.lobbies(host_id);
CREATE INDEX IF NOT EXISTS lobbies_empty_idx ON public.lobbies(player_count, empty_since) WHERE player_count = 0;

CREATE OR REPLACE FUNCTION public.valid_meld(cards integer[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  WITH c AS (
    SELECT
      (v % 52) % 13 + 1 AS r,
      CASE WHEN (v % 52) % 13 + 1 = 1 THEN 14 ELSE (v % 52) % 13 + 1 END AS rh,
      (v % 52) / 13 AS s
    FROM unnest(cards) v
  )
  SELECT cardinality(cards) >= 3 AND (
    (SELECT count(DISTINCT r) = 1 AND count(DISTINCT s) = count(*) FROM c)
    OR
    (
      SELECT count(DISTINCT s) = 1
        AND count(DISTINCT r) = count(*)
        AND (
          max(r) - min(r) + 1 = count(*)
          OR max(rh) - min(rh) + 1 = count(*)
        )
      FROM c
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.winning_groups(cards integer[], triples_only boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  n integer := cardinality(cards);
  mask integer;
  chosen integer[];
  remaining integer[];
  rest jsonb;
  i integer;
BEGIN
  IF n = 0 THEN
    RETURN '[]'::jsonb;
  END IF;
  IF n < 3 OR n > 10 THEN
    RETURN NULL;
  END IF;
  FOR mask IN 1..((1 << n) - 1) LOOP
    IF (mask & 1) = 0 THEN
      CONTINUE;
    END IF;
    chosen := '{}';
    remaining := '{}';
    FOR i IN 1..n LOOP
      IF (mask & (1 << (i - 1))) <> 0 THEN
        chosen := array_append(chosen, cards[i]);
      ELSE
        remaining := array_append(remaining, cards[i]);
      END IF;
    END LOOP;
    IF (NOT triples_only OR cardinality(chosen) = 3) AND public.valid_meld(chosen) THEN
      rest := public.winning_groups(remaining, triples_only);
      IF rest IS NOT NULL THEN
        RETURN jsonb_build_array(to_jsonb(chosen)) || rest;
      END IF;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.pife_pick_unmatched_card(cards integer[])
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  n integer := cardinality(cards);
  i integer;
  j integer;
  k integer;
  ci integer;
  cj integer;
  ri integer;
  si integer;
  rj integer;
  sj integer;
  score integer;
  best_card integer;
  best_score integer := 2147483647;
  in_meld boolean;
  has_earlier_dup boolean;
  rem integer[];
BEGIN
  IF n IS NULL OR n = 0 THEN
    RETURN NULL;
  END IF;
  IF n = 1 THEN
    RETURN cards[1];
  END IF;

  FOR i IN 1..n LOOP
    ci := cards[i];
    ri := (ci % 52) % 13 + 1;
    si := (ci % 52) / 13;
    score := 0;

    IF n = 10 THEN
      rem := array_remove(cards, ci);
      IF public.winning_groups(rem, false) IS NOT NULL THEN
        RETURN ci;
      END IF;
    END IF;

    in_meld := false;
    FOR j IN 1..n LOOP
      IF j = i THEN
        CONTINUE;
      END IF;
      FOR k IN (j + 1)..n LOOP
        IF k = i THEN
          CONTINUE;
        END IF;
        IF public.valid_meld(ARRAY[ci, cards[j], cards[k]]) THEN
          in_meld := true;
          EXIT;
        END IF;
      END LOOP;
      IF in_meld THEN
        EXIT;
      END IF;
    END LOOP;

    IF in_meld THEN
      score := score + 100;
    END IF;

    has_earlier_dup := false;
    FOR j IN 1..n LOOP
      IF j = i THEN
        CONTINUE;
      END IF;
      cj := cards[j];
      rj := (cj % 52) % 13 + 1;
      sj := (cj % 52) / 13;

      IF ri = rj AND si = sj THEN
        IF j < i THEN
          has_earlier_dup := true;
        END IF;
        score := score - 8;
      ELSIF ri = rj AND si <> sj THEN
        score := score + 14;
      ELSIF si = sj THEN
        IF abs(ri - rj) = 1 OR (ri = 1 AND rj = 13) OR (ri = 13 AND rj = 1) THEN
          score := score + 15;
        ELSIF abs(ri - rj) = 2 OR (ri = 1 AND rj = 12) OR (ri = 12 AND rj = 1) THEN
          score := score + 6;
        END IF;
      END IF;
    END LOOP;

    IF has_earlier_dup THEN
      score := score - 35;
    END IF;

    IF score < best_score THEN
      best_score := score;
      best_card := ci;
    END IF;
  END LOOP;

  RETURN best_card;
END;
$$;

CREATE OR REPLACE FUNCTION public.pife_initial_draw_pick_internal(
  p_room uuid,
  p_player_id uuid
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  g public.game_states;
  d integer[];
  card integer;
  picks jsonb;
  picked_cnt integer;
  max_val integer;
  tied_uids uuid[];
BEGIN
  SELECT * INTO g FROM public.game_states WHERE lobby_id = p_room;
  IF g.lobby_id IS NULL OR g.phase <> 'initial_draw' THEN
    RAISE EXCEPTION 'O sorteio inicial não está ativo.';
  END IF;
  IF g.initial_draw_resolved_at IS NOT NULL THEN
    RAISE EXCEPTION 'O sorteio inicial já foi definido.';
  END IF;
  IF NOT (p_player_id = ANY(g.initial_draw_participants)) THEN
    RAISE EXCEPTION 'Você não precisa retirar carta nesta rodada do sorteio.';
  END IF;
  IF g.initial_draw_picks ? p_player_id::text THEN
    RAISE EXCEPTION 'Você já retirou sua carta nesta rodada do sorteio.';
  END IF;

  d := g.deck;
  IF coalesce(cardinality(d), 0) = 0 THEN
    -- Safety reshuffle if an extraordinary number of consecutive ties exhausted all 104 cards
    SELECT array_agg(v ORDER BY gen_random_uuid()) INTO d
    FROM generate_series(0, 103) v
    WHERE NOT EXISTS (
      SELECT 1
      FROM jsonb_each_text(g.initial_draw_picks) kv
      WHERE kv.value::int = v
    );
  END IF;

  card := d[1];
  d := d[2:cardinality(d)];
  picks := g.initial_draw_picks || jsonb_build_object(p_player_id::text, card);

  SELECT count(*)::int INTO picked_cnt
  FROM unnest(g.initial_draw_participants) uid
  WHERE picks ? uid::text;

  IF picked_cnt < cardinality(g.initial_draw_participants) THEN
    UPDATE public.game_states
    SET
      deck = d,
      initial_draw_picks = picks,
      updated_at = now()
    WHERE lobby_id = p_room;
    RETURN;
  END IF;

  -- Compare drawn cards: K (13) > Q (12) > J (11) > 10 > ... > 2 > A (1); suits never break ties
  SELECT max((((picks->>uid::text)::int % 52) % 13) + 1) INTO max_val
  FROM unnest(g.initial_draw_participants) uid;

  SELECT coalesce(array_agg(m.user_id ORDER BY m.seat), '{}') INTO tied_uids
  FROM public.lobby_members m
  WHERE m.lobby_id = p_room
    AND m.user_id = ANY(g.initial_draw_participants)
    AND ((((picks->>m.user_id::text)::int % 52) % 13) + 1) = max_val;

  IF cardinality(tied_uids) = 1 THEN
    UPDATE public.game_states
    SET
      deck = d,
      initial_draw_picks = picks,
      initial_starter_id = tied_uids[1],
      initial_draw_done = true,
      initial_draw_resolved_at = now(),
      updated_at = now()
    WHERE lobby_id = p_room;
  ELSE
    UPDATE public.game_states
    SET
      deck = d,
      initial_draw_prev_picks = picks,
      initial_draw_picks = '{}'::jsonb,
      initial_draw_participants = tied_uids,
      initial_draw_round = g.initial_draw_round + 1,
      updated_at = now()
    WHERE lobby_id = p_room;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.pife_record_action_event(
  p_room uuid,
  p_type text,
  p_player_id uuid,
  p_player_name text,
  p_card integer DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_seq bigint;
  v_card integer;
  v_entry jsonb;
  v_log jsonb;
BEGIN
  IF p_room IS NULL OR p_player_id IS NULL THEN
    RETURN;
  END IF;
  IF p_type NOT IN ('card_drawn_from_deck', 'card_drawn_from_discard', 'card_discarded') THEN
    RETURN;
  END IF;

  -- Privacy guarantee: never persist or reveal card identity for closed deck draws
  v_card := CASE WHEN p_type = 'card_drawn_from_deck' THEN NULL ELSE p_card END;

  UPDATE public.game_states
  SET action_seq = action_seq + 1
  WHERE lobby_id = p_room
  RETURNING action_seq, action_log INTO v_seq, v_log;

  IF v_seq IS NULL THEN
    RETURN;
  END IF;

  v_entry := jsonb_build_object(
    'id', v_seq,
    'type', p_type,
    'player_id', p_player_id,
    'player_name', coalesce(nullif(trim(coalesce(p_player_name, '')), ''), 'Jogador'),
    'card', v_card,
    'created_at', now()
  );

  SELECT coalesce(jsonb_agg(e ORDER BY (e->>'id')::bigint ASC), '[]'::jsonb)
  INTO v_log
  FROM (
    SELECT elem AS e
    FROM jsonb_array_elements(coalesce(v_log, '[]'::jsonb) || jsonb_build_array(v_entry)) AS elem
    ORDER BY (elem->>'id')::bigint DESC
    LIMIT 20
  ) recent;

  UPDATE public.game_states
  SET action_log = v_log
  WHERE lobby_id = p_room;
END;
$$;

CREATE OR REPLACE FUNCTION public.pife_apply_turn_timeout(p_room uuid)
RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
  l public.lobbies;
  g public.game_states;
  x public.lobby_members;
  h integer[];
  d integer[];
  shuffled integer[];
  card integer;
  drawn integer;
  next_uid uuid;
  present_match_cnt integer;
  in_grace_cnt integer;
BEGIN
  SELECT * INTO l FROM public.lobbies WHERE id = p_room FOR UPDATE;
  IF l.id IS NULL OR l.status <> 'playing' THEN
    RETURN false;
  END IF;
  SELECT * INTO g FROM public.game_states WHERE lobby_id = p_room;
  IF g.lobby_id IS NULL OR g.phase IN ('round_end', 'initial_draw') OR g.turn_id IS NULL THEN
    RETURN false;
  END IF;
  IF g.updated_at > now() - interval '20 seconds' THEN
    RETURN false;
  END IF;

  -- Pause AFK turn timeout while the sole remaining player is waiting for an opponent's 10s return timer
  SELECT count(*) INTO present_match_cnt
  FROM public.lobby_members
  WHERE lobby_id = p_room
    AND NOT abandoned
    AND NOT eliminated
    AND NOT waiting_next_match
    AND left_at IS NULL;

  SELECT count(*) INTO in_grace_cnt
  FROM public.lobby_members
  WHERE lobby_id = p_room
    AND NOT abandoned
    AND NOT eliminated
    AND NOT waiting_next_match
    AND NOT waiting_next_round
    AND left_at IS NOT NULL
    AND left_at > now() - interval '10 seconds';

  IF present_match_cnt = 1 AND in_grace_cnt > 0 THEN
    RETURN false;
  END IF;

  SELECT * INTO x FROM public.lobby_members WHERE lobby_id = p_room AND user_id = g.turn_id;
  IF x.user_id IS NULL THEN
    RETURN false;
  END IF;

  h := x.hand;
  d := g.discard;
  card := NULL;
  drawn := NULL;

  IF cardinality(h) > 0 THEN
    card := public.pife_pick_unmatched_card(h);
    IF card IS NOT NULL THEN
      h := array_remove(h, card);
      d := array_append(d, card);
    END IF;
  END IF;

  IF g.phase = 'draw' THEN
    IF cardinality(g.deck) = 0 AND cardinality(d) >= 2 THEN
      SELECT array_agg(v ORDER BY random()) INTO shuffled
      FROM unnest(d[1:cardinality(d) - 1]) v;
      g.deck := coalesce(shuffled, '{}');
      d := ARRAY[d[cardinality(d)]];
    END IF;

    IF cardinality(g.deck) > 0 THEN
      drawn := g.deck[1];
      g.deck := g.deck[2:cardinality(g.deck)];
      h := array_append(h, drawn);
    END IF;
  END IF;

  UPDATE public.lobby_members
  SET hand = h, hand_motion = NULL
  WHERE lobby_id = p_room AND user_id = g.turn_id;

  SELECT user_id INTO next_uid
  FROM public.lobby_members
  WHERE lobby_id = p_room
    AND NOT abandoned
    AND NOT eliminated
    AND NOT waiting_next_match
    AND NOT waiting_next_round
    AND user_id <> g.turn_id
  ORDER BY (seat - x.seat + l.capacity) % l.capacity
  LIMIT 1;

  IF next_uid IS NULL THEN
    next_uid := g.turn_id;
  END IF;

  UPDATE public.game_states
  SET
    deck = g.deck,
    discard = d,
    last_discard_by = CASE WHEN card IS NOT NULL THEN g.turn_id ELSE last_discard_by END,
    turn_id = next_uid,
    phase = 'draw',
    first_turn_extra_draw = false,
    last_drawn_card = NULL,
    updated_at = now()
  WHERE lobby_id = p_room;

  IF drawn IS NOT NULL THEN
    PERFORM public.pife_record_action_event(
      p_room,
      'card_drawn_from_deck',
      g.turn_id,
      x.player_name,
      NULL
    );
  END IF;

  IF card IS NOT NULL THEN
    PERFORM public.pife_record_action_event(
      p_room,
      'card_discarded',
      g.turn_id,
      x.player_name,
      card
    );
  END IF;

  UPDATE public.lobbies
  SET revision = revision + 1
  WHERE id = p_room;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.pife_sync_room(p_room uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  l public.lobbies;
  g public.game_states;
  x record;
  returned_cards integer[];
  next_uid uuid;
  next_host uuid;
  present_cnt integer;
  present_match_cnt integer;
  in_grace_cnt integer;
  active_round_cnt integer;
  survivor_uid uuid;
  changed boolean := false;
BEGIN
  SELECT * INTO l FROM public.lobbies WHERE id = p_room FOR UPDATE;
  IF l.id IS NULL THEN
    RETURN;
  END IF;
  SELECT * INTO g FROM public.game_states WHERE lobby_id = p_room;

  IF l.status = 'playing' AND g.lobby_id IS NOT NULL THEN
    -- Detect players who closed their browser/app silently (no heartbeat for >20s)
    UPDATE public.lobby_members
    SET left_at = now()
    WHERE lobby_id = p_room
      AND NOT abandoned
      AND left_at IS NULL
      AND last_seen_at <= now() - interval '20 seconds';

    -- Handle initial_draw stage: auto-advance to round 1 after winner reveal, or auto-pick for AFK/disconnected players
    IF g.phase = 'initial_draw' THEN
      IF g.initial_draw_resolved_at IS NOT NULL THEN
        IF g.initial_draw_resolved_at <= now() - interval '3.5 seconds' THEN
          PERFORM public.pife_deal_round(p_room, 1, g.initial_starter_id);
          UPDATE public.lobbies SET revision = revision + 1 WHERE id = p_room;
        END IF;
      ELSE
        -- Auto-pick for any participant who disconnected (>10s) or after 20s AFK so the draw never stalls
        FOR x IN
          SELECT m.user_id, m.left_at
          FROM public.lobby_members m
          WHERE m.lobby_id = p_room
            AND m.user_id = ANY(g.initial_draw_participants)
            AND NOT (g.initial_draw_picks ? m.user_id::text)
            AND (
              (m.left_at IS NOT NULL AND m.left_at <= now() - interval '10 seconds')
              OR g.updated_at <= now() - interval '20 seconds'
            )
          ORDER BY m.seat
        LOOP
          SELECT * INTO g FROM public.game_states WHERE lobby_id = p_room;
          IF g.phase = 'initial_draw'
            AND g.initial_draw_resolved_at IS NULL
            AND x.user_id = ANY(g.initial_draw_participants)
            AND NOT (g.initial_draw_picks ? x.user_id::text)
          THEN
            PERFORM public.pife_initial_draw_pick_internal(p_room, x.user_id);
            UPDATE public.lobbies SET revision = revision + 1 WHERE id = p_room;
          END IF;
        END LOOP;
      END IF;
    END IF;

    SELECT * INTO g FROM public.game_states WHERE lobby_id = p_room;

    -- Process all players whose 10s return grace window has expired (skip card returns during initial_draw)
    IF g.phase <> 'initial_draw' THEN
      FOR x IN
      SELECT *
      FROM public.lobby_members
      WHERE lobby_id = p_room
        AND left_at IS NOT NULL
        AND left_at <= now() - interval '10 seconds'
        AND NOT abandoned
        AND NOT eliminated
        AND NOT waiting_next_match
        AND NOT waiting_next_round
      ORDER BY seat
    LOOP
      IF g.phase <> 'round_end' AND cardinality(x.hand) > 0 THEN
        SELECT array_agg(v ORDER BY random()) INTO returned_cards
        FROM unnest(x.hand) v;
        g.deck := g.deck || coalesce(returned_cards, '{}');
      END IF;

      UPDATE public.lobby_members
      SET waiting_next_round = true, hand = '{}', hand_motion = NULL
      WHERE lobby_id = p_room AND user_id = x.user_id;

      IF g.last_discard_by = x.user_id THEN
        g.last_discard_by := NULL;
      END IF;

      IF g.turn_id = x.user_id AND g.phase <> 'round_end' THEN
        SELECT user_id INTO next_uid
        FROM public.lobby_members
        WHERE lobby_id = p_room
          AND NOT abandoned
          AND NOT eliminated
          AND NOT waiting_next_match
          AND NOT waiting_next_round
          AND user_id <> x.user_id
        ORDER BY (seat - x.seat + l.capacity) % l.capacity
        LIMIT 1;
        g.turn_id := next_uid;
        g.phase := 'draw';
        g.updated_at := now();
      END IF;

      changed := true;
    END LOOP;

    IF changed THEN
      UPDATE public.game_states
      SET
        deck = g.deck,
        last_discard_by = g.last_discard_by,
        turn_id = g.turn_id,
        phase = g.phase,
        round_winner_id = g.round_winner_id,
        updated_at = g.updated_at
      WHERE lobby_id = p_room;

      UPDATE public.lobbies
      SET revision = revision + 1
      WHERE id = p_room;
    END IF;
    END IF;

    -- Count match players physically present vs. opponents still inside their 10s return grace window
    SELECT count(*) INTO present_match_cnt
    FROM public.lobby_members
    WHERE lobby_id = p_room
      AND NOT abandoned
      AND NOT eliminated
      AND NOT waiting_next_match
      AND left_at IS NULL;

    SELECT count(*) INTO in_grace_cnt
    FROM public.lobby_members
    WHERE lobby_id = p_room
      AND NOT abandoned
      AND NOT eliminated
      AND NOT waiting_next_match
      AND NOT waiting_next_round
      AND left_at IS NOT NULL
      AND left_at > now() - interval '10 seconds';

    IF present_match_cnt = 1 AND in_grace_cnt = 0 THEN
      -- Sole player remaining in the room after all opponents' return timers expired -> award match victory!
      SELECT user_id INTO survivor_uid
      FROM public.lobby_members
      WHERE lobby_id = p_room
        AND NOT abandoned
        AND NOT eliminated
        AND NOT waiting_next_match
        AND left_at IS NULL
      ORDER BY seat
      LIMIT 1;

      UPDATE public.lobby_members
      SET abandoned = true, left_at = NULL
      WHERE lobby_id = p_room
        AND left_at IS NOT NULL
        AND left_at <= now() - interval '10 seconds';

      UPDATE public.lobbies
      SET status = 'finished', revision = revision + 1
      WHERE id = p_room;

      UPDATE public.game_states
      SET
        winner_id = survivor_uid,
        round_winner_id = survivor_uid,
        updated_at = now()
      WHERE lobby_id = p_room;

      l.status := 'finished';
    ELSIF present_match_cnt >= 2 AND in_grace_cnt = 0 AND g.phase NOT IN ('round_end', 'initial_draw') THEN
      -- If everyone else in the current round expired but another present player is waiting_next_round, deal the next round
      SELECT count(*) INTO active_round_cnt
      FROM public.lobby_members
      WHERE lobby_id = p_room
        AND NOT abandoned
        AND NOT eliminated
        AND NOT waiting_next_match
        AND NOT waiting_next_round
        AND left_at IS NULL;

      IF active_round_cnt = 1 THEN
        SELECT user_id INTO survivor_uid
        FROM public.lobby_members
        WHERE lobby_id = p_room
          AND NOT abandoned
          AND NOT eliminated
          AND NOT waiting_next_match
          AND NOT waiting_next_round
          AND left_at IS NULL
        ORDER BY seat
        LIMIT 1;

        PERFORM public.pife_deal_round(p_room, g.round_number + 1, survivor_uid);
        UPDATE public.lobbies
        SET revision = revision + 1
        WHERE id = p_room;
      END IF;
    END IF;

    -- Automatically execute AFK turn timeout on the server once 20s have elapsed (unless waiting alone for opponent's 10s return)
    IF l.status = 'playing'
      AND NOT (present_match_cnt = 1 AND in_grace_cnt > 0)
      AND g.phase NOT IN ('round_end', 'initial_draw')
      AND g.turn_id IS NOT NULL
      AND g.updated_at <= now() - interval '20 seconds'
    THEN
      PERFORM public.pife_apply_turn_timeout(p_room);
    END IF;
  ELSIF l.status IN ('waiting', 'finished') THEN
    DELETE FROM public.lobby_members
    WHERE lobby_id = p_room
      AND left_at IS NOT NULL
      AND left_at <= now() - interval '10 seconds';
  END IF;

  SELECT count(*) INTO present_cnt
  FROM public.lobby_members
  WHERE lobby_id = p_room
    AND NOT abandoned
    AND left_at IS NULL
    AND last_seen_at > now() - interval '30 seconds';

  -- Queued players (waiting_next_match / waiting_next_round) must never keep a lobby alive by themselves
  IF present_cnt = 0 OR NOT EXISTS (
    SELECT 1
    FROM public.lobby_members
    WHERE lobby_id = p_room
      AND NOT abandoned
      AND left_at IS NULL
      AND NOT waiting_next_match
      AND NOT waiting_next_round
      AND last_seen_at > now() - interval '30 seconds'
  ) THEN
    DELETE FROM public.lobbies WHERE id = p_room;
    RETURN;
  END IF;

  IF present_cnt <> l.player_count THEN
    SELECT user_id INTO next_host
    FROM public.lobby_members
    WHERE lobby_id = p_room AND NOT abandoned AND left_at IS NULL
    ORDER BY (user_id = l.host_id) DESC, seat ASC
    LIMIT 1;

    UPDATE public.lobbies
    SET
      player_count = present_cnt,
      host_id = next_host,
      revision = revision + 1
    WHERE id = p_room;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.pife_cleanup_empty_lobbies()
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  removed integer;
BEGIN
  DELETE FROM public.lobbies l
  WHERE l.player_count = 0
    OR NOT EXISTS (
      SELECT 1
      FROM public.lobby_members m
      WHERE m.lobby_id = l.id
        AND NOT m.abandoned
        AND m.left_at IS NULL
        AND NOT m.waiting_next_match
        AND NOT m.waiting_next_round
        AND m.last_seen_at > now() - interval '30 seconds'
    )
    OR (
      l.status = 'finished'
      AND EXISTS (
        SELECT 1
        FROM public.game_states g
        WHERE g.lobby_id = l.id
          AND g.updated_at <= now() - interval '5 minutes'
      )
    );
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$;

CREATE OR REPLACE FUNCTION public.pife_deal_round(
  p_room uuid,
  p_round_number integer,
  p_first_turn uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  d integer[];
  x record;
  starter uuid;
  present_cnt integer;
  next_host uuid;
BEGIN
  -- Remove anyone still absent or abandoned when the new round starts; disqualify 0-token players; promote ALL present queued players into this round
  DELETE FROM public.lobby_members
  WHERE lobby_id = p_room AND (abandoned OR left_at IS NOT NULL);

  UPDATE public.lobby_members
  SET eliminated = true, hand = '{}', hand_motion = NULL
  WHERE lobby_id = p_room AND points <= 0 AND NOT waiting_next_match AND NOT waiting_next_round;

  UPDATE public.lobby_members
  SET waiting_next_round = false, waiting_next_match = false
  WHERE lobby_id = p_room AND NOT abandoned AND NOT eliminated AND left_at IS NULL AND points > 0;

  SELECT count(*) INTO present_cnt
  FROM public.lobby_members
  WHERE lobby_id = p_room AND NOT abandoned AND left_at IS NULL;

  SELECT user_id INTO next_host
  FROM public.lobby_members
  WHERE lobby_id = p_room AND NOT abandoned AND left_at IS NULL
  ORDER BY seat
  LIMIT 1;

  UPDATE public.lobbies
  SET
    player_count = present_cnt,
    host_id = CASE
      WHEN host_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.lobby_members WHERE lobby_id = p_room AND user_id = host_id
      ) THEN host_id
      ELSE next_host
    END
  WHERE id = p_room;

  SELECT array_agg(v ORDER BY gen_random_uuid()) INTO d FROM generate_series(0, 103) v;

  UPDATE public.lobby_members
  SET hand = '{}', hand_motion = NULL
  WHERE lobby_id = p_room AND (abandoned OR eliminated OR waiting_next_match OR waiting_next_round);

  FOR x IN
    SELECT user_id
    FROM public.lobby_members
    WHERE lobby_id = p_room
      AND NOT abandoned
      AND NOT eliminated
      AND NOT waiting_next_match
      AND NOT waiting_next_round
    ORDER BY seat
  LOOP
    UPDATE public.lobby_members
    SET hand = d[1:9], hand_motion = NULL
    WHERE lobby_id = p_room AND user_id = x.user_id;
    d := d[10:cardinality(d)];
  END LOOP;

  IF p_first_turn IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.lobby_members
    WHERE lobby_id = p_room
      AND user_id = p_first_turn
      AND NOT abandoned
      AND NOT eliminated
      AND NOT waiting_next_match
      AND NOT waiting_next_round
  ) THEN
    starter := p_first_turn;
  ELSE
    SELECT user_id INTO starter
    FROM public.lobby_members
    WHERE lobby_id = p_room
      AND NOT abandoned
      AND NOT eliminated
      AND NOT waiting_next_match
      AND NOT waiting_next_round
    ORDER BY random()
    LIMIT 1;
  END IF;

  UPDATE public.game_states
  SET
    deck = d,
    discard = '{}',
    turn_id = starter,
    phase = 'draw',
    round_number = p_round_number,
    round_winner_id = NULL,
    last_discard_by = NULL,
    first_turn_extra_draw = true,
    last_drawn_card = NULL,
    initial_draw_done = true,
    initial_draw_resolved_at = NULL,
    revealed = '[]'::jsonb,
    updated_at = now()
  WHERE lobby_id = p_room;
END;
$$;

CREATE OR REPLACE FUNCTION public.pife_action(
  p_action text,
  p_player_id uuid,
  p_player_secret uuid,
  p_room uuid DEFAULT NULL,
  p_payload jsonb DEFAULT '{}'
)
RETURNS uuid
LANGUAGE plpgsql
AS $$
DECLARE
  l public.lobbies;
  g public.game_states;
  p public.lobby_members;
  d integer[];
  h integer[];
  candidate_hand integer[];
  card integer;
  candidate_card integer;
  discard_card integer;
  cnt integer;
  new_count integer;
  gained_tokens integer;
  winner_seat integer;
  next_uid uuid;
  next_host uuid;
  groups jsonb;
  x record;
  v_name text;
  v_room_name text;
  v_capacity integer;
  v_match_tokens integer;
  v_loss_penalty integer;
  v_win_cards integer;
  v_waiting boolean;
  v_action text := p_action;
  v_room uuid := p_room;
BEGIN
  PERFORM public.pife_cleanup_empty_lobbies();

  IF p_player_id IS NULL OR p_player_secret IS NULL THEN
    RAISE EXCEPTION 'Informe seu nome para jogar.';
  END IF;

  IF v_action = 'create' THEN
    v_room_name := trim(coalesce(p_payload->>'name', ''));
    v_capacity := (p_payload->>'capacity')::int;
    v_match_tokens := coalesce((p_payload->>'match_tokens')::int, 10);
    v_loss_penalty := coalesce((p_payload->>'loss_penalty')::int, 1);
    v_win_cards := (p_payload->>'win_cards')::int;

    IF length(v_room_name) < 3 OR length(v_room_name) > 50 THEN
      RAISE EXCEPTION 'O nome da sala deve ter entre 3 e 50 caracteres.';
    END IF;
    IF v_capacity IS NULL OR v_capacity < 2 OR v_capacity > 6 THEN
      RAISE EXCEPTION 'A sala deve ter entre 2 e 6 jogadores.';
    END IF;
    IF v_match_tokens < 1 OR v_match_tokens > 100000 THEN
      RAISE EXCEPTION 'Os tokens da partida devem estar entre 1 e 100.000.';
    END IF;
    IF v_loss_penalty < 1 OR v_loss_penalty > v_match_tokens THEN
      RAISE EXCEPTION 'O desconto por vitória deve estar entre 1 e os tokens da partida.';
    END IF;
    IF v_win_cards NOT IN (9, 10) THEN
      RAISE EXCEPTION 'Escolha bater com 9 ou 10 cartas.';
    END IF;

    INSERT INTO public.lobbies(name, host_id, capacity, match_tokens, loss_penalty, win_cards, private)
    VALUES (
      v_room_name,
      p_player_id,
      v_capacity,
      v_match_tokens,
      v_loss_penalty,
      v_win_cards,
      coalesce((p_payload->>'private')::boolean, false)
    )
    RETURNING * INTO l;

    INSERT INTO public.game_states(lobby_id, invite)
    VALUES (l.id, upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)));

    v_room := l.id;
    v_action := 'join';
  ELSIF v_action = 'invite' THEN
    SELECT lobby_id INTO v_room
    FROM public.game_states
    WHERE invite = upper(trim(coalesce(p_payload->>'code', '')));
    IF v_room IS NULL THEN
      RAISE EXCEPTION 'Código de convite não encontrado.';
    END IF;
    v_action := 'join';
  END IF;

  IF p_action NOT IN ('create', 'timeout') THEN
    PERFORM public.pife_sync_room(v_room);
  END IF;

  SELECT * INTO l FROM public.lobbies WHERE id = v_room FOR UPDATE;
  IF l.id IS NULL THEN
    RAISE EXCEPTION 'Sala não encontrada ou expirada.';
  END IF;
  SELECT * INTO g FROM public.game_states WHERE lobby_id = v_room;
  SELECT * INTO p FROM public.lobby_members WHERE lobby_id = v_room AND user_id = p_player_id;

  IF v_action = 'join' THEN
    v_name := trim(coalesce(p_payload->>'player_name', ''));
    IF p.user_id IS NOT NULL THEN
      IF p.player_secret <> p_player_secret THEN
        RAISE EXCEPTION 'Identificação inválida para esta sala.';
      END IF;
      IF NOT p.abandoned THEN
        IF p.left_at IS NOT NULL THEN
          UPDATE public.lobby_members
          SET
            left_at = NULL,
            last_seen_at = now(),
            player_name = CASE WHEN length(v_name) BETWEEN 2 AND 24 THEN v_name ELSE player_name END
          WHERE lobby_id = v_room AND user_id = p_player_id;

          SELECT count(*) INTO new_count
          FROM public.lobby_members
          WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL;

          UPDATE public.lobbies
          SET player_count = new_count, empty_since = NULL, revision = revision + 1
          WHERE id = v_room;

          IF l.status = 'playing' AND g.lobby_id IS NOT NULL AND g.updated_at <= now() - interval '15 seconds' THEN
            UPDATE public.game_states
            SET updated_at = now()
            WHERE lobby_id = v_room;
          END IF;
        ELSIF length(v_name) BETWEEN 2 AND 24 AND v_name <> p.player_name THEN
          UPDATE public.lobby_members
          SET player_name = v_name, last_seen_at = now()
          WHERE lobby_id = v_room AND user_id = p_player_id;
          UPDATE public.lobbies SET revision = revision + 1 WHERE id = v_room;
        END IF;
        RETURN v_room;
      END IF;
    END IF;

    IF length(v_name) < 2 OR length(v_name) > 24 THEN
      RAISE EXCEPTION 'Digite um nome entre 2 e 24 caracteres.';
    END IF;
    IF l.private AND l.host_id <> p_player_id AND coalesce(upper(trim(p_payload->>'code')), '') <> coalesce(g.invite, '') THEN
      RAISE EXCEPTION 'Esta sala exige um código de convite.';
    END IF;
    IF l.status NOT IN ('waiting', 'playing') THEN
      RAISE EXCEPTION 'Esta partida já foi encerrada.';
    END IF;

    -- Free seats held by previously abandoned players so open spots are always joinable
    DELETE FROM public.lobby_members
    WHERE lobby_id = v_room AND abandoned;

    SELECT count(*) INTO new_count
    FROM public.lobby_members
    WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL;

    IF new_count >= l.capacity THEN
      RAISE EXCEPTION 'A sala está cheia.';
    END IF;

    SELECT min(s) INTO cnt
    FROM generate_series(0, l.capacity - 1) s
    WHERE NOT EXISTS (
      SELECT 1 FROM public.lobby_members WHERE lobby_id = v_room AND seat = s
    );
    IF cnt IS NULL THEN
      RAISE EXCEPTION 'A sala está cheia.';
    END IF;

    -- Mid-match joiners wait ONLY for the current round and automatically enter the next round
    v_waiting := (l.status = 'playing');

    INSERT INTO public.lobby_members(lobby_id, user_id, player_name, player_secret, seat, points, waiting_next_match, waiting_next_round)
    VALUES (v_room, p_player_id, v_name, p_player_secret, cnt, l.match_tokens, false, v_waiting);

    SELECT count(*) INTO new_count
    FROM public.lobby_members
    WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL;

    UPDATE public.lobbies
    SET
      player_count = new_count,
      host_id = coalesce(host_id, p_player_id),
      empty_since = NULL,
      revision = revision + 1
    WHERE id = v_room;

    RETURN v_room;
  END IF;

  IF p.user_id IS NULL OR p.player_secret <> p_player_secret OR p.abandoned THEN
    RAISE EXCEPTION 'Você não participa desta sala.';
  END IF;

  UPDATE public.lobby_members
  SET last_seen_at = now()
  WHERE lobby_id = v_room AND user_id = p_player_id;

  IF v_action = 'start' THEN
    IF l.host_id <> p_player_id OR l.status <> 'waiting' THEN
      RAISE EXCEPTION 'Somente o anfitrião pode iniciar.';
    END IF;
    IF l.player_count < 2 THEN
      RAISE EXCEPTION 'São necessários pelo menos 2 jogadores para iniciar.';
    END IF;

    UPDATE public.lobby_members
    SET waiting_next_match = false, eliminated = false, points = l.match_tokens, hand = '{}'
    WHERE lobby_id = v_room AND NOT abandoned;

    IF NOT g.initial_draw_done THEN
      -- Stage "Sorteio inicial": dynamically identify ALL confirmed players present and shuffle 104 cards
      SELECT array_agg(v ORDER BY gen_random_uuid()) INTO d FROM generate_series(0, 103) v;

      UPDATE public.game_states
      SET
        deck = d,
        discard = '{}',
        turn_id = NULL,
        phase = 'initial_draw',
        round_number = 1,
        round_winner_id = NULL,
        last_discard_by = NULL,
        first_turn_extra_draw = false,
        last_drawn_card = NULL,
        initial_starter_id = NULL,
        initial_draw_round = 1,
        initial_draw_participants = coalesce(
          (
            SELECT array_agg(user_id ORDER BY seat)
            FROM public.lobby_members
            WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL
          ),
          '{}'
        ),
        initial_draw_picks = '{}'::jsonb,
        initial_draw_prev_picks = '{}'::jsonb,
        initial_draw_resolved_at = NULL,
        winner_id = NULL,
        revealed = '[]'::jsonb,
        action_log = '[]'::jsonb,
        updated_at = now()
      WHERE lobby_id = v_room;
    ELSE
      UPDATE public.game_states SET action_log = '[]'::jsonb WHERE lobby_id = v_room;
      PERFORM public.pife_deal_round(v_room, 1, g.initial_starter_id);
    END IF;

    UPDATE public.lobbies
    SET status = 'playing', empty_since = NULL, revision = revision + 1
    WHERE id = v_room;
    RETURN v_room;
  END IF;

  IF v_action = 'initial_draw_pick' THEN
    IF l.status <> 'playing' OR g.phase <> 'initial_draw' THEN
      RAISE EXCEPTION 'O sorteio inicial não está ativo.';
    END IF;
    PERFORM public.pife_initial_draw_pick_internal(v_room, p_player_id);
    UPDATE public.lobbies SET revision = revision + 1 WHERE id = v_room;
    RETURN v_room;
  END IF;

  IF v_action = 'begin_after_draw' THEN
    IF l.status <> 'playing' OR g.phase <> 'initial_draw' THEN
      RETURN v_room;
    END IF;
    IF g.initial_draw_resolved_at IS NULL OR g.initial_starter_id IS NULL THEN
      RAISE EXCEPTION 'O sorteio inicial ainda não terminou.';
    END IF;
    PERFORM public.pife_deal_round(v_room, 1, g.initial_starter_id);
    UPDATE public.lobbies SET revision = revision + 1 WHERE id = v_room;
    RETURN v_room;
  END IF;

  IF v_action = 'new_match' THEN
    IF l.status <> 'finished' THEN
      RAISE EXCEPTION 'A partida atual ainda não terminou.';
    END IF;
    IF l.host_id IS NOT NULL
      AND l.host_id <> p_player_id
      AND EXISTS (
        SELECT 1 FROM public.lobby_members
        WHERE lobby_id = v_room AND user_id = l.host_id AND NOT abandoned
      )
    THEN
      RAISE EXCEPTION 'Somente o anfitrião pode iniciar a nova partida.';
    END IF;

    DELETE FROM public.lobby_members WHERE lobby_id = v_room AND (abandoned OR left_at IS NOT NULL);

    UPDATE public.lobby_members
    SET
      points = l.match_tokens,
      eliminated = false,
      waiting_next_match = false,
      waiting_next_round = false,
      left_at = NULL,
      hand = '{}'
    WHERE lobby_id = v_room;

    SELECT count(*) INTO cnt FROM public.lobby_members WHERE lobby_id = v_room;
    SELECT user_id INTO next_host
    FROM public.lobby_members
    WHERE lobby_id = v_room
    ORDER BY (user_id = l.host_id) DESC, seat ASC
    LIMIT 1;

    IF cnt >= 2 THEN
      PERFORM public.pife_deal_round(v_room, 1, NULL);
      UPDATE public.game_states SET winner_id = NULL, action_log = '[]'::jsonb WHERE lobby_id = v_room;
      UPDATE public.lobbies
      SET
        status = 'playing',
        player_count = cnt,
        host_id = next_host,
        empty_since = NULL,
        revision = revision + 1
      WHERE id = v_room;
    ELSE
      UPDATE public.game_states
      SET
        deck = '{}',
        discard = '{}',
        turn_id = NULL,
        phase = 'draw',
        round_number = 1,
        round_winner_id = NULL,
        last_discard_by = NULL,
        winner_id = NULL,
        revealed = '[]'::jsonb,
        action_log = '[]'::jsonb,
        updated_at = now()
      WHERE lobby_id = v_room;
      UPDATE public.lobbies
      SET
        status = 'waiting',
        player_count = cnt,
        host_id = next_host,
        empty_since = CASE WHEN cnt = 0 THEN now() ELSE NULL END,
        revision = revision + 1
      WHERE id = v_room;
    END IF;
    RETURN v_room;
  END IF;

  IF v_action = 'leave' THEN
    IF l.status IN ('waiting', 'finished') OR p.waiting_next_match OR p.waiting_next_round OR p.eliminated OR p.points <= 0 THEN
      DELETE FROM public.lobby_members WHERE lobby_id = v_room AND user_id = p_player_id;
      SELECT user_id INTO next_uid
      FROM public.lobby_members
      WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL
      ORDER BY seat
      LIMIT 1;
      SELECT count(*) INTO new_count
      FROM public.lobby_members
      WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL;
      IF new_count = 0 OR NOT EXISTS (
        SELECT 1
        FROM public.lobby_members
        WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL AND NOT waiting_next_match AND NOT waiting_next_round
      ) THEN
        DELETE FROM public.lobbies WHERE id = v_room;
      ELSE
        UPDATE public.lobbies
        SET
          player_count = new_count,
          host_id = CASE WHEN host_id = p_player_id THEN next_uid ELSE host_id END,
          empty_since = NULL,
          revision = revision + 1
        WHERE id = v_room;
      END IF;
    ELSIF l.status = 'playing' THEN
      UPDATE public.lobby_members
      SET left_at = now()
      WHERE lobby_id = v_room AND user_id = p_player_id;

      SELECT count(*) INTO new_count
      FROM public.lobby_members
      WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL;

      IF new_count = 0 OR NOT EXISTS (
        SELECT 1
        FROM public.lobby_members
        WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL AND NOT waiting_next_match AND NOT waiting_next_round
      ) THEN
        DELETE FROM public.lobbies WHERE id = v_room;
      ELSE
        SELECT user_id INTO next_host
        FROM public.lobby_members
        WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL
        ORDER BY (user_id = l.host_id) DESC, seat ASC
        LIMIT 1;

        UPDATE public.lobbies
        SET
          player_count = new_count,
          host_id = CASE WHEN host_id = p_player_id THEN next_host ELSE host_id END,
          revision = revision + 1
        WHERE id = v_room;
      END IF;
    END IF;
    RETURN v_room;
  END IF;

  IF l.status <> 'playing' THEN
    RAISE EXCEPTION 'A partida não está em andamento.';
  END IF;

  IF v_action = 'next_round' THEN
    IF g.phase <> 'round_end' THEN
      RAISE EXCEPTION 'A rodada atual ainda está em andamento.';
    END IF;
    IF p.eliminated OR p.points <= 0 THEN
      RAISE EXCEPTION 'Jogadores desclassificados não podem iniciar a próxima rodada.';
    END IF;

    SELECT count(*) INTO cnt
    FROM public.lobby_members
    WHERE lobby_id = v_room
      AND NOT abandoned
      AND NOT eliminated
      AND points > 0
      AND left_at IS NULL;

    IF cnt <= 1 THEN
      SELECT user_id INTO next_uid
      FROM public.lobby_members
      WHERE lobby_id = v_room
        AND NOT abandoned
        AND NOT eliminated
        AND points > 0
        AND left_at IS NULL
      ORDER BY seat
      LIMIT 1;
      DELETE FROM public.lobby_members WHERE lobby_id = v_room AND (abandoned OR left_at IS NOT NULL);
      UPDATE public.lobbies SET status = 'finished', player_count = cnt, revision = revision + 1 WHERE id = v_room;
      UPDATE public.game_states SET winner_id = next_uid, updated_at = now() WHERE lobby_id = v_room;
    ELSE
      -- The round winner must NOT start the next round; rotate to the next eligible seat in table order (including queued players entering now)
      SELECT seat INTO winner_seat
      FROM public.lobby_members
      WHERE lobby_id = v_room AND user_id = g.round_winner_id;

      IF winner_seat IS NOT NULL THEN
        SELECT user_id INTO next_uid
        FROM public.lobby_members
        WHERE lobby_id = v_room
          AND NOT abandoned
          AND NOT eliminated
          AND points > 0
          AND left_at IS NULL
          AND user_id <> g.round_winner_id
        ORDER BY (seat - winner_seat + l.capacity) % l.capacity
        LIMIT 1;
      ELSE
        SELECT user_id INTO next_uid
        FROM public.lobby_members
        WHERE lobby_id = v_room
          AND NOT abandoned
          AND NOT eliminated
          AND points > 0
          AND left_at IS NULL
        ORDER BY seat
        LIMIT 1;
      END IF;

      PERFORM public.pife_deal_round(v_room, g.round_number + 1, next_uid);
      UPDATE public.lobbies SET revision = revision + 1 WHERE id = v_room;
    END IF;
    RETURN v_room;
  END IF;

  IF p.waiting_next_match THEN
    RAISE EXCEPTION 'Aguarde a próxima rodada começar para entrar na mesa.';
  END IF;

  IF g.phase = 'initial_draw' THEN
    RAISE EXCEPTION 'Finalize o sorteio inicial antes de jogar.';
  END IF;

  IF g.phase = 'round_end' THEN
    RAISE EXCEPTION 'Inicie a próxima rodada para continuar.';
  END IF;

  IF p.waiting_next_round THEN
    RAISE EXCEPTION 'Você saiu desta rodada e entrará automaticamente na próxima.';
  END IF;

  IF v_action = 'timeout' THEN
    IF NOT public.pife_apply_turn_timeout(v_room) THEN
      RAISE EXCEPTION 'O jogador ainda tem tempo para jogar.';
    END IF;
    RETURN v_room;
  END IF;

  IF p.eliminated OR p.points <= 0 THEN
    RAISE EXCEPTION 'Você foi desclassificado desta partida.';
  END IF;

  IF v_action = 'win_discard' THEN
    IF g.phase <> 'draw' THEN
      RAISE EXCEPTION 'Só é possível bater com a lixeira antes do jogador da vez comprar.';
    END IF;
    IF cardinality(g.discard) = 0 THEN
      RAISE EXCEPTION 'A lixeira está vazia.';
    END IF;
    IF g.last_discard_by = p_player_id THEN
      RAISE EXCEPTION 'Você não pode bater com a carta que acabou de descartar.';
    END IF;
    IF cardinality(p.hand) <> 9 THEN
      RAISE EXCEPTION 'Quantidade incorreta de cartas na mão.';
    END IF;

    card := (p_payload->>'card')::int;
    candidate_card := g.discard[cardinality(g.discard)];
    discard_card := NULL;
    groups := NULL;

    IF l.win_cards = 10 THEN
      candidate_hand := array_append(p.hand, candidate_card);
      groups := public.winning_groups(candidate_hand, false);
      IF groups IS NULL THEN
        RAISE EXCEPTION 'A carta da lixeira não fecha um jogo válido na sua mão.';
      END IF;
      h := candidate_hand;
    ELSE
      IF card IS NOT NULL AND card = ANY(p.hand) THEN
        candidate_hand := array_append(array_remove(p.hand, card), candidate_card);
        groups := public.winning_groups(candidate_hand, false);
        IF groups IS NOT NULL THEN
          discard_card := card;
          h := candidate_hand;
        END IF;
      END IF;

      IF groups IS NULL THEN
        FOREACH card IN ARRAY p.hand LOOP
          candidate_hand := array_append(array_remove(p.hand, card), candidate_card);
          groups := public.winning_groups(candidate_hand, false);
          IF groups IS NOT NULL THEN
            discard_card := card;
            h := candidate_hand;
            EXIT;
          END IF;
        END LOOP;
      END IF;

      IF groups IS NULL THEN
        RAISE EXCEPTION 'A carta da lixeira não fecha um jogo válido na sua mão.';
      END IF;
    END IF;

    d := g.discard[1:cardinality(g.discard) - 1];
    IF discard_card IS NOT NULL THEN
      d := array_append(d, discard_card);
    END IF;

    SELECT coalesce(sum(LEAST(points, l.loss_penalty)), 0)::int INTO gained_tokens
    FROM public.lobby_members
    WHERE lobby_id = v_room
      AND user_id <> p_player_id
      AND NOT abandoned
      AND NOT eliminated
      AND NOT waiting_next_match
      AND NOT waiting_next_round;

    UPDATE public.lobby_members
    SET
      points = GREATEST(0, points - l.loss_penalty),
      eliminated = (points - l.loss_penalty <= 0),
      hand = CASE WHEN points - l.loss_penalty <= 0 THEN '{}' ELSE hand END,
      hand_motion = CASE WHEN points - l.loss_penalty <= 0 THEN NULL ELSE hand_motion END
    WHERE lobby_id = v_room
      AND user_id <> p_player_id
      AND NOT abandoned
      AND NOT eliminated
      AND NOT waiting_next_match
      AND NOT waiting_next_round;

    UPDATE public.lobby_members
    SET
      hand = h,
      hand_motion = NULL,
      points = points + gained_tokens
    WHERE lobby_id = v_room AND user_id = p_player_id;

    -- Count all present players eligible for the next round (including players queued for the next round)
    SELECT count(*) INTO cnt
    FROM public.lobby_members
    WHERE lobby_id = v_room
      AND NOT abandoned
      AND NOT eliminated
      AND points > 0
      AND left_at IS NULL;

    IF cnt <= 1 THEN
      UPDATE public.lobbies SET status = 'finished', revision = revision + 1 WHERE id = v_room;
      UPDATE public.game_states
      SET
        discard = d,
        last_discard_by = CASE WHEN discard_card IS NOT NULL THEN p_player_id ELSE NULL END,
        first_turn_extra_draw = false,
        last_drawn_card = NULL,
        winner_id = p_player_id,
        round_winner_id = p_player_id,
        revealed = coalesce(groups, '[]'::jsonb),
        updated_at = now()
      WHERE lobby_id = v_room;
    ELSE
      UPDATE public.game_states
      SET
        discard = d,
        last_discard_by = CASE WHEN discard_card IS NOT NULL THEN p_player_id ELSE NULL END,
        first_turn_extra_draw = false,
        last_drawn_card = NULL,
        round_winner_id = p_player_id,
        phase = 'round_end',
        revealed = coalesce(groups, '[]'::jsonb),
        updated_at = now()
      WHERE lobby_id = v_room;
      UPDATE public.lobbies SET revision = revision + 1 WHERE id = v_room;
    END IF;
    PERFORM public.pife_record_action_event(
      v_room,
      'card_drawn_from_discard',
      p_player_id,
      p.player_name,
      candidate_card
    );
    IF discard_card IS NOT NULL THEN
      PERFORM public.pife_record_action_event(
        v_room,
        'card_discarded',
        p_player_id,
        p.player_name,
        discard_card
      );
    END IF;
    RETURN v_room;
  END IF;

  IF g.turn_id <> p_player_id THEN
    RAISE EXCEPTION 'Aguarde a sua vez.';
  END IF;

  IF v_action IN ('draw', 'pickup') THEN
    IF g.phase <> 'draw' THEN
      RAISE EXCEPTION 'Você já comprou uma carta.';
    END IF;
    IF v_action = 'pickup' THEN
      IF cardinality(g.discard) = 0 THEN
        RAISE EXCEPTION 'A lixeira está vazia.';
      END IF;
      IF g.last_discard_by = p_player_id THEN
        RAISE EXCEPTION 'Você não pode pegar a carta que acabou de descartar — puxe do monte.';
      END IF;
      card := g.discard[cardinality(g.discard)];
      UPDATE public.game_states
      SET
        discard = discard[1:cardinality(discard) - 1],
        last_discard_by = NULL,
        first_turn_extra_draw = false,
        last_drawn_card = NULL
      WHERE lobby_id = v_room;
    ELSE
      IF cardinality(g.deck) = 0 THEN
        IF cardinality(g.discard) < 2 THEN
          RAISE EXCEPTION 'Não há cartas para comprar. Pegue a lixeira.';
        END IF;
        SELECT array_agg(v ORDER BY random()) INTO d
        FROM unnest(g.discard[1:cardinality(g.discard) - 1]) v;
        g.deck := d;
        UPDATE public.game_states
        SET discard = ARRAY[g.discard[cardinality(g.discard)]]
        WHERE lobby_id = v_room;
      END IF;
      card := g.deck[1];
      UPDATE public.game_states
      SET deck = g.deck[2:cardinality(g.deck)]
      WHERE lobby_id = v_room;
    END IF;
    UPDATE public.lobby_members
    SET hand = array_append(hand, card)
    WHERE lobby_id = v_room AND user_id = p_player_id;
    UPDATE public.game_states
    SET
      phase = 'discard',
      last_drawn_card = CASE WHEN v_action = 'draw' AND first_turn_extra_draw THEN card ELSE NULL END,
      updated_at = now()
    WHERE lobby_id = v_room;
    IF v_action = 'pickup' THEN
      PERFORM public.pife_record_action_event(
        v_room,
        'card_drawn_from_discard',
        p_player_id,
        p.player_name,
        card
      );
    ELSE
      PERFORM public.pife_record_action_event(
        v_room,
        'card_drawn_from_deck',
        p_player_id,
        p.player_name,
        NULL
      );
    END IF;
  ELSIF v_action = 'win' THEN
    card := (p_payload->>'card')::int;
    h := p.hand;
    discard_card := NULL;
    groups := NULL;

    IF l.win_cards = 9 THEN
      IF g.phase = 'draw' AND cardinality(h) = 9 THEN
        groups := public.winning_groups(h, false);
        IF groups IS NULL THEN
          RAISE EXCEPTION 'Suas cartas ainda não formam jogos válidos.';
        END IF;
      ELSIF g.phase = 'discard' AND cardinality(h) = 10 THEN
        IF card IS NOT NULL AND card = ANY(h) THEN
          candidate_hand := array_remove(h, card);
          groups := public.winning_groups(candidate_hand, false);
          IF groups IS NOT NULL THEN
            discard_card := card;
            h := candidate_hand;
          END IF;
        END IF;

        IF groups IS NULL THEN
          FOREACH candidate_card IN ARRAY h LOOP
            candidate_hand := array_remove(h, candidate_card);
            groups := public.winning_groups(candidate_hand, false);
            IF groups IS NOT NULL THEN
              discard_card := candidate_card;
              h := candidate_hand;
              EXIT;
            END IF;
          END LOOP;
        END IF;

        IF groups IS NULL THEN
          RAISE EXCEPTION 'Suas cartas ainda não formam jogos válidos.';
        END IF;
      ELSE
        RAISE EXCEPTION 'Compre uma carta primeiro.';
      END IF;
    ELSE
      IF g.phase <> 'discard' THEN
        RAISE EXCEPTION 'Compre uma carta primeiro.';
      END IF;
      IF cardinality(h) <> 10 THEN
        RAISE EXCEPTION 'Quantidade incorreta de cartas.';
      END IF;
      groups := public.winning_groups(h, false);
      IF groups IS NULL THEN
        RAISE EXCEPTION 'Suas cartas ainda não formam jogos válidos.';
      END IF;
    END IF;

    SELECT coalesce(sum(LEAST(points, l.loss_penalty)), 0)::int INTO gained_tokens
    FROM public.lobby_members
    WHERE lobby_id = v_room
      AND user_id <> p_player_id
      AND NOT abandoned
      AND NOT eliminated
      AND NOT waiting_next_match
      AND NOT waiting_next_round;

    UPDATE public.lobby_members
    SET
      points = GREATEST(0, points - l.loss_penalty),
      eliminated = (points - l.loss_penalty <= 0),
      hand = CASE WHEN points - l.loss_penalty <= 0 THEN '{}' ELSE hand END,
      hand_motion = CASE WHEN points - l.loss_penalty <= 0 THEN NULL ELSE hand_motion END
    WHERE lobby_id = v_room
      AND user_id <> p_player_id
      AND NOT abandoned
      AND NOT eliminated
      AND NOT waiting_next_match
      AND NOT waiting_next_round;

    UPDATE public.lobby_members
    SET
      hand = h,
      hand_motion = NULL,
      points = points + gained_tokens
    WHERE lobby_id = v_room AND user_id = p_player_id;

    -- Count all present players eligible for the next round (including players queued for the next round)
    SELECT count(*) INTO cnt
    FROM public.lobby_members
    WHERE lobby_id = v_room
      AND NOT abandoned
      AND NOT eliminated
      AND points > 0
      AND left_at IS NULL;

    IF cnt <= 1 THEN
      UPDATE public.lobbies SET status = 'finished', revision = revision + 1 WHERE id = v_room;
      UPDATE public.game_states
      SET
        discard = CASE WHEN discard_card IS NOT NULL THEN array_append(discard, discard_card) ELSE discard END,
        first_turn_extra_draw = false,
        last_drawn_card = NULL,
        winner_id = p_player_id,
        round_winner_id = p_player_id,
        revealed = coalesce(groups, '[]'::jsonb),
        updated_at = now()
      WHERE lobby_id = v_room;
    ELSE
      UPDATE public.game_states
      SET
        discard = CASE WHEN discard_card IS NOT NULL THEN array_append(discard, discard_card) ELSE discard END,
        first_turn_extra_draw = false,
        last_drawn_card = NULL,
        round_winner_id = p_player_id,
        phase = 'round_end',
        revealed = coalesce(groups, '[]'::jsonb),
        updated_at = now()
      WHERE lobby_id = v_room;
      UPDATE public.lobbies SET revision = revision + 1 WHERE id = v_room;
    END IF;
    IF discard_card IS NOT NULL THEN
      PERFORM public.pife_record_action_event(
        v_room,
        'card_discarded',
        p_player_id,
        p.player_name,
        discard_card
      );
    END IF;
    RETURN v_room;
  ELSIF v_action = 'discard' THEN
    IF g.phase <> 'discard' THEN
      RAISE EXCEPTION 'Compre uma carta primeiro.';
    END IF;
    card := (p_payload->>'card')::int;
    h := p.hand;
    IF card IS NULL OR NOT card = ANY(h) THEN
      RAISE EXCEPTION 'Selecione uma carta da sua mão.';
    END IF;
    h := array_remove(h, card);

    UPDATE public.lobby_members
    SET hand = h, hand_motion = NULL
    WHERE lobby_id = v_room AND user_id = p_player_id;

    IF g.first_turn_extra_draw AND g.last_drawn_card IS NOT NULL AND card = g.last_drawn_card THEN
      -- First player returned the exact same card drawn from the deck -> earns 2nd draw from the deck!
      UPDATE public.game_states
      SET
        discard = array_append(discard, card),
        last_discard_by = p_player_id,
        phase = 'draw',
        turn_id = p_player_id,
        first_turn_extra_draw = false,
        last_drawn_card = NULL,
        updated_at = now()
      WHERE lobby_id = v_room;
    ELSE
      SELECT user_id INTO next_uid
      FROM public.lobby_members
      WHERE lobby_id = v_room
        AND NOT abandoned
        AND NOT eliminated
        AND NOT waiting_next_match
        AND NOT waiting_next_round
        AND user_id <> p_player_id
      ORDER BY (seat - p.seat + l.capacity) % l.capacity
      LIMIT 1;

      UPDATE public.game_states
      SET
        discard = array_append(discard, card),
        last_discard_by = p_player_id,
        phase = 'draw',
        turn_id = next_uid,
        first_turn_extra_draw = false,
        last_drawn_card = NULL,
        updated_at = now()
      WHERE lobby_id = v_room;
    END IF;
    PERFORM public.pife_record_action_event(
      v_room,
      'card_discarded',
      p_player_id,
      p.player_name,
      card
    );
  ELSE
    RAISE EXCEPTION 'Ação inválida.';
  END IF;

  UPDATE public.lobbies SET revision = revision + 1 WHERE id = v_room;
  RETURN v_room;
END;
$$;

CREATE OR REPLACE FUNCTION public.pife_room(
  p_room uuid,
  p_player_id uuid,
  p_player_secret uuid
)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  l public.lobbies;
  g public.game_states;
  m public.lobby_members;
  present_cnt integer;
BEGIN
  PERFORM public.pife_sync_room(p_room);

  SELECT * INTO m
  FROM public.lobby_members
  WHERE lobby_id = p_room AND user_id = p_player_id AND player_secret = p_player_secret;

  IF p_player_id IS NULL OR p_player_secret IS NULL OR m.user_id IS NULL THEN
    RAISE EXCEPTION 'Entre na sala para visualizar a partida.';
  END IF;

  IF m.left_at IS NOT NULL THEN
    UPDATE public.lobby_members
    SET left_at = NULL, last_seen_at = now()
    WHERE lobby_id = p_room AND user_id = p_player_id;

    SELECT count(*) INTO present_cnt
    FROM public.lobby_members
    WHERE lobby_id = p_room AND NOT abandoned AND left_at IS NULL;

    UPDATE public.lobbies
    SET player_count = present_cnt, empty_since = NULL, revision = revision + 1
    WHERE id = p_room;

    UPDATE public.game_states
    SET updated_at = now()
    WHERE lobby_id = p_room
      AND updated_at <= now() - interval '15 seconds';
  ELSIF m.last_seen_at < now() - interval '5 seconds' THEN
    UPDATE public.lobby_members
    SET last_seen_at = now()
    WHERE lobby_id = p_room AND user_id = p_player_id;
  END IF;

  SELECT * INTO l FROM public.lobbies WHERE id = p_room;
  IF l.id IS NULL THEN
    RAISE EXCEPTION 'Sala não encontrada ou expirada.';
  END IF;
  SELECT * INTO g FROM public.game_states WHERE lobby_id = p_room;

  RETURN jsonb_build_object(
    'lobby', to_jsonb(l),
    'invite', CASE WHEN l.host_id = p_player_id AND l.private THEN g.invite ELSE NULL END,
    'deck_count', cardinality(g.deck),
    'top_discard', g.discard[cardinality(g.discard)],
    'turn_id', g.turn_id,
    'phase', g.phase,
    'round_number', g.round_number,
    'round_winner_id', g.round_winner_id,
    'last_discard_by', g.last_discard_by,
    'first_turn_extra_draw', g.first_turn_extra_draw,
    'last_drawn_card', CASE WHEN g.turn_id = p_player_id THEN g.last_drawn_card ELSE NULL END,
    'initial_draw_done', g.initial_draw_done,
    'initial_starter_id', g.initial_starter_id,
    'initial_draw_round', g.initial_draw_round,
    'initial_draw_participants', to_jsonb(g.initial_draw_participants),
    'initial_draw_picks', g.initial_draw_picks,
    'initial_draw_prev_picks', g.initial_draw_prev_picks,
    'initial_draw_resolved_at', g.initial_draw_resolved_at,
    'winner_id', g.winner_id,
    'revealed', g.revealed,
    'action_log', coalesce(g.action_log, '[]'::jsonb),
    'updated_at', g.updated_at,
    'server_now', now(),
    'players', (
      SELECT coalesce(
        jsonb_agg(
          jsonb_build_object(
            'user_id', user_id,
            'player_name', player_name,
            'seat', seat,
            'points', points,
            'eliminated', eliminated,
            'waiting_next_match', waiting_next_match,
            'waiting_next_round', waiting_next_round,
            'left_at', left_at,
            'hand_motion', CASE
              WHEN hand_motion IS NOT NULL
                AND coalesce((hand_motion->>'updated_at')::timestamptz, to_timestamp(0)) > now() - interval '8 seconds'
              THEN hand_motion
              ELSE NULL
            END,
            'abandoned', abandoned,
            'card_count', cardinality(hand),
            'hand', CASE
              WHEN user_id = p_player_id OR g.phase = 'round_end' OR l.status = 'finished'
              THEN to_jsonb(hand)
              ELSE '[]'::jsonb
            END
          )
          ORDER BY seat
        ),
        '[]'::jsonb
      )
      FROM public.lobby_members
      WHERE lobby_id = p_room
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.pife_hand_motion(
  p_room uuid,
  p_player_id uuid,
  p_player_secret uuid,
  p_kind text,
  p_from_idx integer DEFAULT NULL,
  p_to_idx integer DEFAULT NULL,
  p_seq bigint DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_kind text := lower(trim(coalesce(p_kind, 'idle')));
BEGIN
  IF p_room IS NULL OR p_player_id IS NULL OR p_player_secret IS NULL THEN
    RETURN;
  END IF;
  IF v_kind NOT IN ('idle', 'drag_hand', 'drag_table', 'reorder', 'sort') THEN
    RETURN;
  END IF;

  IF v_kind = 'idle' THEN
    UPDATE public.lobby_members
    SET hand_motion = NULL, last_seen_at = now()
    WHERE lobby_id = p_room
      AND user_id = p_player_id
      AND player_secret = p_player_secret
      AND NOT abandoned;
    RETURN;
  END IF;

  UPDATE public.lobby_members
  SET
    hand_motion = jsonb_build_object(
      'kind', v_kind,
      'from_idx', GREATEST(0, LEAST(9, coalesce(p_from_idx, 0))),
      'to_idx', GREATEST(0, LEAST(9, coalesce(p_to_idx, coalesce(p_from_idx, 0)))),
      'seq', coalesce(p_seq, (extract(epoch from now()) * 1000)::bigint),
      'updated_at', now()
    ),
    last_seen_at = now()
  WHERE lobby_id = p_room
    AND user_id = p_player_id
    AND player_secret = p_player_secret
    AND NOT abandoned;
END;
$$;
