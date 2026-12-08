-- Schema completo do Poker (Neon PostgreSQL)
-- Integrado à mesma base de dados do Pife Club, com tabelas e rotinas totalmente isoladas.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.poker_lobbies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 3 AND 50),
  host_id uuid,
  capacity integer NOT NULL DEFAULT 6 CHECK (capacity BETWEEN 2 AND 9),
  starting_chips integer NOT NULL DEFAULT 1000 CHECK (starting_chips BETWEEN 100 AND 1000000),
  small_blind integer NOT NULL DEFAULT 10 CHECK (small_blind >= 1),
  big_blind integer NOT NULL DEFAULT 20 CHECK (big_blind >= 2),
  private boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'playing', 'finished')),
  player_count integer NOT NULL DEFAULT 0,
  revision integer NOT NULL DEFAULT 1,
  empty_since timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.poker_members (
  lobby_id uuid NOT NULL REFERENCES public.poker_lobbies(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  player_name text NOT NULL,
  player_secret uuid NOT NULL,
  seat integer NOT NULL CHECK (seat BETWEEN 0 AND 8),
  chips integer NOT NULL DEFAULT 1000,
  hand integer[] NOT NULL DEFAULT '{}',
  round_bet integer NOT NULL DEFAULT 0,
  hand_bet integer NOT NULL DEFAULT 0,
  folded boolean NOT NULL DEFAULT false,
  all_in boolean NOT NULL DEFAULT false,
  acted boolean NOT NULL DEFAULT false,
  spectating boolean NOT NULL DEFAULT false,
  waiting_next_hand boolean NOT NULL DEFAULT false,
  last_action text,
  last_action_amount integer,
  left_at timestamptz,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  abandoned boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (lobby_id, user_id),
  UNIQUE (lobby_id, seat)
);

CREATE TABLE IF NOT EXISTS public.poker_states (
  lobby_id uuid PRIMARY KEY REFERENCES public.poker_lobbies(id) ON DELETE CASCADE,
  invite text UNIQUE,
  hand_number integer NOT NULL DEFAULT 0,
  phase text NOT NULL DEFAULT 'waiting'
    CHECK (phase IN ('waiting', 'dealer_draw', 'preflop', 'flop', 'turn', 'river', 'showdown')),
  deck integer[] NOT NULL DEFAULT '{}',
  community integer[] NOT NULL DEFAULT '{}',
  pot integer NOT NULL DEFAULT 0,
  side_pots jsonb NOT NULL DEFAULT '[]'::jsonb,
  current_bet integer NOT NULL DEFAULT 0,
  min_raise integer NOT NULL DEFAULT 20,
  dealer_seat integer,
  sb_user_id uuid,
  bb_user_id uuid,
  turn_id uuid,
  dealer_draw_done boolean NOT NULL DEFAULT false,
  dealer_draw_round integer NOT NULL DEFAULT 1,
  dealer_draw_participants uuid[] NOT NULL DEFAULT '{}',
  dealer_draw_cards jsonb NOT NULL DEFAULT '{}'::jsonb,
  dealer_draw_prev_cards jsonb NOT NULL DEFAULT '{}'::jsonb,
  dealer_draw_revealed boolean NOT NULL DEFAULT false,
  dealer_draw_tied_ids uuid[] NOT NULL DEFAULT '{}',
  dealer_draw_winner_id uuid,
  dealer_draw_stage_at timestamptz,
  last_event text,
  event_log jsonb NOT NULL DEFAULT '[]'::jsonb,
  showdown_result jsonb,
  hand_ended_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.poker_states
  ADD COLUMN IF NOT EXISTS dealer_draw_done boolean NOT NULL DEFAULT false;

ALTER TABLE public.poker_states
  ADD COLUMN IF NOT EXISTS dealer_draw_round integer NOT NULL DEFAULT 1;

ALTER TABLE public.poker_states
  ADD COLUMN IF NOT EXISTS dealer_draw_participants uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE public.poker_states
  ADD COLUMN IF NOT EXISTS dealer_draw_cards jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.poker_states
  ADD COLUMN IF NOT EXISTS dealer_draw_prev_cards jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.poker_states
  ADD COLUMN IF NOT EXISTS dealer_draw_revealed boolean NOT NULL DEFAULT false;

ALTER TABLE public.poker_states
  ADD COLUMN IF NOT EXISTS dealer_draw_tied_ids uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE public.poker_states
  ADD COLUMN IF NOT EXISTS dealer_draw_winner_id uuid;

ALTER TABLE public.poker_states
  ADD COLUMN IF NOT EXISTS dealer_draw_stage_at timestamptz;

DO $$
BEGIN
  ALTER TABLE public.poker_lobbies DROP CONSTRAINT IF EXISTS poker_lobbies_capacity_check;
  ALTER TABLE public.poker_lobbies
    ADD CONSTRAINT poker_lobbies_capacity_check
    CHECK (capacity BETWEEN 2 AND 9);

  ALTER TABLE public.poker_members DROP CONSTRAINT IF EXISTS poker_members_seat_check;
  ALTER TABLE public.poker_members
    ADD CONSTRAINT poker_members_seat_check
    CHECK (seat BETWEEN 0 AND 8);

  ALTER TABLE public.poker_states DROP CONSTRAINT IF EXISTS poker_states_phase_check;
  ALTER TABLE public.poker_states
    ADD CONSTRAINT poker_states_phase_check
    CHECK (phase IN ('waiting', 'dealer_draw', 'preflop', 'flop', 'turn', 'river', 'showdown'));
END;
$$;

CREATE INDEX IF NOT EXISTS poker_members_user_idx ON public.poker_members(user_id);
CREATE INDEX IF NOT EXISTS poker_lobbies_status_idx ON public.poker_lobbies(status, private);

CREATE OR REPLACE FUNCTION public.poker_hand_category_name(p_cat integer)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_cat
    WHEN 9 THEN 'Royal Flush'
    WHEN 8 THEN 'Straight Flush'
    WHEN 7 THEN 'Quadra'
    WHEN 6 THEN 'Full House'
    WHEN 5 THEN 'Flush'
    WHEN 4 THEN 'Sequência'
    WHEN 3 THEN 'Trinca'
    WHEN 2 THEN 'Dois Pares'
    WHEN 1 THEN 'Um Par'
    ELSE 'Carta Alta'
  END;
$$;

CREATE OR REPLACE FUNCTION public.poker_eval_5(c integer[])
RETURNS bigint
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  s1 integer;
  s2 integer;
  s3 integer;
  s4 integer;
  s5 integer;
  is_flush boolean;
  sr integer[];
  g_ranks integer[];
  g_cnts integer[];
  straight_high integer := 0;
  cat integer := 0;
  t1 integer := 0;
  t2 integer := 0;
  t3 integer := 0;
  t4 integer := 0;
  t5 integer := 0;
BEGIN
  IF cardinality(c) <> 5 THEN
    RETURN 0;
  END IF;

  s1 := (c[1] % 52) / 13;
  s2 := (c[2] % 52) / 13;
  s3 := (c[3] % 52) / 13;
  s4 := (c[4] % 52) / 13;
  s5 := (c[5] % 52) / 13;
  is_flush := (s1 = s2 AND s2 = s3 AND s3 = s4 AND s4 = s5);

  SELECT array_agg(r ORDER BY r DESC) INTO sr
  FROM (
    SELECT CASE WHEN (v % 13) = 0 THEN 14 ELSE (v % 13) + 1 END AS r
    FROM unnest(c) v
  ) sub;

  SELECT array_agg(r ORDER BY cnt DESC, r DESC), array_agg(cnt ORDER BY cnt DESC, r DESC)
  INTO g_ranks, g_cnts
  FROM (
    SELECT r, count(*)::int AS cnt
    FROM unnest(sr) r
    GROUP BY r
  ) grp;

  IF cardinality(g_ranks) = 5 THEN
    IF sr[1] - sr[5] = 4 THEN
      straight_high := sr[1];
    ELSIF sr = ARRAY[14, 5, 4, 3, 2] THEN
      straight_high := 5;
    END IF;
  END IF;

  IF is_flush AND straight_high = 14 THEN
    cat := 9; t1 := 14; t2 := 13; t3 := 12; t4 := 11; t5 := 10;
  ELSIF is_flush AND straight_high > 0 THEN
    cat := 8; t1 := straight_high;
  ELSIF g_cnts[1] = 4 THEN
    cat := 7; t1 := g_ranks[1]; t2 := g_ranks[2];
  ELSIF g_cnts[1] = 3 AND g_cnts[2] = 2 THEN
    cat := 6; t1 := g_ranks[1]; t2 := g_ranks[2];
  ELSIF is_flush THEN
    cat := 5; t1 := sr[1]; t2 := sr[2]; t3 := sr[3]; t4 := sr[4]; t5 := sr[5];
  ELSIF straight_high > 0 THEN
    cat := 4; t1 := straight_high;
  ELSIF g_cnts[1] = 3 THEN
    cat := 3; t1 := g_ranks[1]; t2 := g_ranks[2]; t3 := g_ranks[3];
  ELSIF g_cnts[1] = 2 AND g_cnts[2] = 2 THEN
    cat := 2; t1 := g_ranks[1]; t2 := g_ranks[2]; t3 := g_ranks[3];
  ELSIF g_cnts[1] = 2 THEN
    cat := 1; t1 := g_ranks[1]; t2 := g_ranks[2]; t3 := g_ranks[3]; t4 := g_ranks[4];
  ELSE
    cat := 0; t1 := sr[1]; t2 := sr[2]; t3 := sr[3]; t4 := sr[4]; t5 := sr[5];
  END IF;

  RETURN (cat::bigint * 1048576)
       + (t1::bigint * 65536)
       + (t2::bigint * 4096)
       + (t3::bigint * 256)
       + (t4::bigint * 16)
       + t5::bigint;
END;
$$;

CREATE OR REPLACE FUNCTION public.poker_eval_7(cards integer[])
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  n integer := coalesce(cardinality(cards), 0);
  a integer;
  b integer;
  c integer;
  d integer;
  e integer;
  combo integer[];
  sc bigint;
  best_score bigint := -1;
  best_combo integer[] := '{}';
  best_cat integer := 0;
BEGIN
  IF n < 5 THEN
    RETURN jsonb_build_object('score', 0, 'category', 0, 'name', 'Carta Alta', 'best_cards', '[]'::jsonb);
  END IF;

  FOR a IN 1..(n - 4) LOOP
    FOR b IN (a + 1)..(n - 3) LOOP
      FOR c IN (b + 1)..(n - 2) LOOP
        FOR d IN (c + 1)..(n - 1) LOOP
          FOR e IN (d + 1)..n LOOP
            combo := ARRAY[cards[a], cards[b], cards[c], cards[d], cards[e]];
            sc := public.poker_eval_5(combo);
            IF sc > best_score THEN
              best_score := sc;
              best_combo := combo;
            END IF;
          END LOOP;
        END LOOP;
      END LOOP;
    END LOOP;
  END LOOP;

  best_cat := (best_score / 1048576)::int;
  RETURN jsonb_build_object(
    'score', best_score,
    'category', best_cat,
    'name', public.poker_hand_category_name(best_cat),
    'best_cards', to_jsonb(best_combo)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.poker_append_event(p_log jsonb, p_text text)
RETURNS jsonb
LANGUAGE sql
AS $$
  SELECT coalesce(
    (
      SELECT jsonb_agg(elem ORDER BY ord)
      FROM (
        SELECT elem, ord
        FROM jsonb_array_elements(
          coalesce(p_log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('text', p_text, 'at', now()))
        ) WITH ORDINALITY AS t(elem, ord)
        ORDER BY ord DESC
        LIMIT 12
      ) trimmed
    ),
    '[]'::jsonb
  );
$$;

CREATE OR REPLACE FUNCTION public.poker_build_side_pots(
  p_room uuid,
  p_refund_uncalled boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  lvl integer;
  prev_lvl integer := 0;
  slice integer;
  contributors integer;
  eligible uuid[];
  slice_amount integer;
  pots jsonb := '[]'::jsonb;
  last_pot jsonb;
  last_elig jsonb;
  cur_elig jsonb;
  pot_count integer;
  refund_uid uuid;
BEGIN
  FOR lvl IN
    SELECT DISTINCT hand_bet
    FROM public.poker_members
    WHERE lobby_id = p_room AND hand_bet > 0
    ORDER BY hand_bet ASC
  LOOP
    slice := lvl - prev_lvl;
    prev_lvl := lvl;
    IF slice <= 0 THEN
      CONTINUE;
    END IF;

    SELECT count(*)::int INTO contributors
    FROM public.poker_members
    WHERE lobby_id = p_room AND hand_bet >= lvl;

    SELECT coalesce(array_agg(user_id ORDER BY user_id), '{}') INTO eligible
    FROM public.poker_members
    WHERE lobby_id = p_room
      AND hand_bet >= lvl
      AND NOT folded
      AND NOT abandoned
      AND NOT spectating
      AND NOT waiting_next_hand;

    -- Refund strictly uncalled excess bet back to the sole contributor when settling
    IF p_refund_uncalled AND contributors = 1 AND cardinality(eligible) = 1 THEN
      refund_uid := eligible[1];
      UPDATE public.poker_members
      SET chips = chips + slice, hand_bet = hand_bet - slice
      WHERE lobby_id = p_room AND user_id = refund_uid;

      UPDATE public.poker_states
      SET pot = GREATEST(0, pot - slice)
      WHERE lobby_id = p_room;
      CONTINUE;
    END IF;

    slice_amount := slice * contributors;
    IF slice_amount <= 0 THEN
      CONTINUE;
    END IF;

    cur_elig := to_jsonb(eligible);
    pot_count := jsonb_array_length(pots);
    IF pot_count > 0 THEN
      last_pot := pots->(pot_count - 1);
      last_elig := last_pot->'eligible';
    ELSE
      last_elig := NULL;
    END IF;

    IF last_elig IS NOT NULL AND last_elig = cur_elig THEN
      pots := jsonb_set(
        pots,
        ARRAY[(pot_count - 1)::text, 'amount'],
        to_jsonb(((last_pot->>'amount')::int) + slice_amount)
      );
    ELSE
      pots := pots || jsonb_build_array(
        jsonb_build_object('amount', slice_amount, 'eligible', cur_elig)
      );
    END IF;
  END LOOP;

  RETURN pots;
END;
$$;

CREATE OR REPLACE FUNCTION public.poker_settle_showdown(
  p_room uuid,
  p_reason text DEFAULT 'showdown'
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  pl public.poker_lobbies;
  g public.poker_states;
  pots jsonb;
  pot_elem jsonb;
  pot_idx integer := 0;
  pot_amt integer;
  elig_ids uuid[];
  m record;
  eval jsonb;
  eval_map jsonb := '{}'::jsonb;
  hands_arr jsonb := '[]'::jsonb;
  winners_arr jsonb := '[]'::jsonb;
  best_score bigint;
  w_uid uuid;
  w_name text;
  w_hand_name text;
  w_best_cards jsonb;
  w_new_chips integer;
  primary_winner jsonb := NULL;
  sole_uid uuid;
  sole_name text;
  final_pot integer;
  summary_text text;
BEGIN
  SELECT * INTO pl FROM public.poker_lobbies WHERE id = p_room;
  SELECT * INTO g FROM public.poker_states WHERE lobby_id = p_room;

  -- Idempotency guard: prevent duplicate Showdown payouts for the same hand
  IF g.lobby_id IS NULL OR g.phase = 'showdown' THEN
    RETURN;
  END IF;

  pots := public.poker_build_side_pots(p_room, true);
  SELECT * INTO g FROM public.poker_states WHERE lobby_id = p_room;
  final_pot := g.pot;

  IF p_reason = 'fold' THEN
    SELECT user_id, player_name INTO sole_uid, sole_name
    FROM public.poker_members
    WHERE lobby_id = p_room
      AND NOT abandoned
      AND NOT spectating
      AND NOT waiting_next_hand
      AND NOT folded
    LIMIT 1;

    IF sole_uid IS NOT NULL AND final_pot > 0 THEN
      UPDATE public.poker_members
      SET chips = chips + final_pot
      WHERE lobby_id = p_room AND user_id = sole_uid
      RETURNING chips INTO w_new_chips;

      primary_winner := jsonb_build_object(
        'user_id', sole_uid,
        'player_name', sole_name,
        'amount', final_pot,
        'hand_name', 'Desistência dos oponentes',
        'best_cards', '[]'::jsonb,
        'pot_index', 0,
        'new_chips', w_new_chips
      );
      winners_arr := jsonb_build_array(primary_winner);
      summary_text := upper(sole_name) || ' VENCEU A MÃO! (+' || final_pot || ' fichas por desistência)';
    ELSE
      summary_text := 'Mão encerrada';
    END IF;
  ELSE
    -- Evaluate all active (non-folded) contenders using all 7 cards (2 hole + 5 community)
    FOR m IN
      SELECT *
      FROM public.poker_members
      WHERE lobby_id = p_room
        AND NOT abandoned
        AND NOT spectating
        AND NOT waiting_next_hand
        AND NOT folded
      ORDER BY seat
    LOOP
      eval := public.poker_eval_7(m.hand || g.community);
      eval_map := jsonb_set(eval_map, ARRAY[m.user_id::text], eval);
      hands_arr := hands_arr || jsonb_build_array(
        jsonb_build_object(
          'user_id', m.user_id,
          'player_name', m.player_name,
          'cards', to_jsonb(m.hand),
          'hand_name', eval->>'name',
          'category', (eval->>'category')::int,
          'score', (eval->>'score')::bigint,
          'best_cards', eval->'best_cards'
        )
      );
    END LOOP;

    -- Award EACH pot (Main Pot + Side Pots) integrally to STRICTLY ONE single winner (NEVER split!)
    -- Ranking: 1) Best 5-card hand + full kickers (score DESC), 2) Exact tie only -> closest clockwise to Dealer button
    FOR pot_elem IN SELECT value FROM jsonb_array_elements(pots) LOOP
      pot_amt := (pot_elem->>'amount')::int;
      SELECT coalesce(array_agg(v::uuid), '{}') INTO elig_ids
      FROM jsonb_array_elements_text(pot_elem->'eligible') v;

      IF pot_amt <= 0 OR cardinality(elig_ids) = 0 THEN
        pot_idx := pot_idx + 1;
        CONTINUE;
      END IF;

      best_score := -1;
      FOREACH w_uid IN ARRAY elig_ids LOOP
        IF ((eval_map->(w_uid::text)->>'score')::bigint) > best_score THEN
          best_score := (eval_map->(w_uid::text)->>'score')::bigint;
        END IF;
      END LOOP;

      -- Pick STRICTLY ONE winner for this pot: highest hand+kickers score, breaking exact ties clockwise from Dealer
      SELECT pm.user_id, pm.player_name INTO w_uid, w_name
      FROM public.poker_members pm
      WHERE pm.lobby_id = p_room
        AND pm.user_id = ANY(elig_ids)
        AND ((eval_map->(pm.user_id::text)->>'score')::bigint) = best_score
      ORDER BY ((pm.seat - coalesce(g.dealer_seat, 0) - 1 + pl.capacity * 2) % pl.capacity) ASC
      LIMIT 1;

      IF w_uid IS NOT NULL THEN
        UPDATE public.poker_members
        SET chips = chips + pot_amt
        WHERE lobby_id = p_room AND user_id = w_uid
        RETURNING chips INTO w_new_chips;

        w_hand_name := eval_map->(w_uid::text)->>'name';
        w_best_cards := eval_map->(w_uid::text)->'best_cards';

        IF pot_idx = 0 THEN
          primary_winner := jsonb_build_object(
            'user_id', w_uid,
            'player_name', w_name,
            'amount', pot_amt,
            'hand_name', w_hand_name,
            'best_cards', w_best_cards,
            'pot_index', 0,
            'new_chips', w_new_chips
          );
        ELSIF primary_winner IS NOT NULL AND (primary_winner->>'user_id')::uuid = w_uid THEN
          -- Same winner took both Main Pot and Side Pot: keep primary_winner total updated
          primary_winner := jsonb_set(
            jsonb_set(
              primary_winner,
              '{amount}',
              to_jsonb(((primary_winner->>'amount')::int) + pot_amt)
            ),
            '{new_chips}',
            to_jsonb(w_new_chips)
          );
        END IF;

        winners_arr := winners_arr || jsonb_build_array(
          jsonb_build_object(
            'user_id', w_uid,
            'player_name', w_name,
            'amount', pot_amt,
            'hand_name', w_hand_name,
            'best_cards', w_best_cards,
            'pot_index', pot_idx,
            'new_chips', w_new_chips
          )
        );
      END IF;

      pot_idx := pot_idx + 1;
    END LOOP;

    IF primary_winner IS NOT NULL THEN
      summary_text := upper(primary_winner->>'player_name') || ' VENCEU A MÃO! (+' || (primary_winner->>'amount') || ' fichas · ' || (primary_winner->>'hand_name') || ')';
    ELSE
      summary_text := 'Mão encerrada';
    END IF;
  END IF;

  -- Immediately disqualify players whose chip stack reached 0
  UPDATE public.poker_members
  SET spectating = true
  WHERE lobby_id = p_room
    AND NOT abandoned
    AND NOT waiting_next_hand
    AND chips <= 0;

  UPDATE public.poker_states
  SET
    phase = 'showdown',
    turn_id = NULL,
    side_pots = pots,
    showdown_result = jsonb_build_object(
      'reason', p_reason,
      'primary_winner', primary_winner,
      'winners', winners_arr,
      'hands', hands_arr,
      'pots', pots
    ),
    last_event = summary_text,
    event_log = public.poker_append_event(event_log, summary_text),
    hand_ended_at = now(),
    updated_at = now()
  WHERE lobby_id = p_room;
END;
$$;

CREATE OR REPLACE FUNCTION public.poker_dealer_draw_rank(p_card integer)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  -- Poker high-card ranking for Dealer Draw: A (14) > K (13) > Q (12) > J (11) > 10 > ... > 2 (suits ignored)
  SELECT CASE WHEN (p_card % 13) = 0 THEN 14 ELSE (p_card % 13) + 1 END;
$$;

CREATE OR REPLACE FUNCTION public.poker_start_dealer_draw(p_room uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  pl public.poker_lobbies;
  d integer[];
  m record;
  participants uuid[] := '{}';
  dealt jsonb := '{}'::jsonb;
  card_id integer;
BEGIN
  SELECT * INTO pl FROM public.poker_lobbies WHERE id = p_room FOR UPDATE;
  IF pl.id IS NULL THEN
    RETURN;
  END IF;

  -- Clean up absent/busted flags for a fresh first-hand draw
  DELETE FROM public.poker_members
  WHERE lobby_id = p_room AND (abandoned OR left_at IS NOT NULL);

  UPDATE public.poker_members
  SET
    hand = '{}',
    round_bet = 0,
    hand_bet = 0,
    folded = false,
    all_in = false,
    acted = false,
    waiting_next_hand = false,
    last_action = NULL,
    last_action_amount = NULL
  WHERE lobby_id = p_room AND NOT spectating AND chips > 0;

  -- Shuffle full 52-card deck (0..51, no jokers) on the server
  SELECT array_agg(v ORDER BY gen_random_uuid()) INTO d FROM generate_series(0, 51) v;

  -- Deal exactly 1 closed card from the shuffled deck to every confirmed present player
  FOR m IN
    SELECT user_id
    FROM public.poker_members
    WHERE lobby_id = p_room
      AND NOT abandoned
      AND left_at IS NULL
      AND NOT spectating
      AND chips > 0
    ORDER BY seat ASC
  LOOP
    card_id := d[1];
    d := d[2:cardinality(d)];
    participants := array_append(participants, m.user_id);
    dealt := dealt || jsonb_build_object(m.user_id::text, card_id);
  END LOOP;

  IF cardinality(participants) < 2 THEN
    RAISE EXCEPTION 'É necessário pelo menos 2 jogadores para iniciar o sorteio do Dealer.';
  END IF;

  UPDATE public.poker_states
  SET
    phase = 'dealer_draw',
    deck = d,
    community = '{}',
    pot = 0,
    side_pots = '[]'::jsonb,
    current_bet = 0,
    dealer_seat = NULL,
    sb_user_id = NULL,
    bb_user_id = NULL,
    turn_id = NULL,
    dealer_draw_round = 1,
    dealer_draw_participants = participants,
    dealer_draw_cards = dealt,
    dealer_draw_prev_cards = '{}'::jsonb,
    dealer_draw_revealed = false,
    dealer_draw_tied_ids = '{}',
    dealer_draw_winner_id = NULL,
    dealer_draw_stage_at = now(),
    showdown_result = NULL,
    hand_ended_at = NULL,
    last_event = 'Sorteio do Dealer iniciado — distribuindo cartas…',
    event_log = jsonb_build_array(
      jsonb_build_object('text', 'Sorteio do Dealer iniciado', 'at', now())
    ),
    updated_at = now()
  WHERE lobby_id = p_room;

  UPDATE public.poker_lobbies
  SET
    status = 'playing',
    player_count = cardinality(participants),
    empty_since = NULL,
    revision = revision + 1
  WHERE id = p_room;
END;
$$;

CREATE OR REPLACE FUNCTION public.poker_dealer_draw_reveal_internal(p_room uuid)
RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
  g public.poker_states;
  uid uuid;
  c integer;
  r integer;
  best_rank integer := -1;
  tied uuid[] := '{}';
  win_uid uuid;
  win_seat integer;
  win_name text;
  ev_text text;
BEGIN
  SELECT * INTO g FROM public.poker_states WHERE lobby_id = p_room;
  IF g.lobby_id IS NULL OR g.phase <> 'dealer_draw' OR g.dealer_draw_revealed OR g.dealer_draw_winner_id IS NOT NULL THEN
    RETURN false;
  END IF;

  FOREACH uid IN ARRAY g.dealer_draw_participants LOOP
    IF g.dealer_draw_cards ? uid::text THEN
      c := (g.dealer_draw_cards->>uid::text)::int;
      r := public.poker_dealer_draw_rank(c);
      IF r > best_rank THEN
        best_rank := r;
        tied := ARRAY[uid];
      ELSIF r = best_rank THEN
        tied := array_append(tied, uid);
      END IF;
    END IF;
  END LOOP;

  IF cardinality(tied) = 1 THEN
    win_uid := tied[1];
    SELECT seat, player_name INTO win_seat, win_name
    FROM public.poker_members
    WHERE lobby_id = p_room AND user_id = win_uid;

    ev_text := coalesce(win_name, 'Jogador') || ' venceu o sorteio e será o Dealer da primeira mão!';

    UPDATE public.poker_states
    SET
      dealer_draw_revealed = true,
      dealer_draw_tied_ids = '{}',
      dealer_draw_winner_id = win_uid,
      dealer_seat = win_seat,
      dealer_draw_done = true,
      dealer_draw_stage_at = now(),
      last_event = ev_text,
      event_log = public.poker_append_event(event_log, ev_text),
      updated_at = now()
    WHERE lobby_id = p_room;
  ELSE
    ev_text := 'Empate na maior carta! Novo sorteio apenas entre os empatados.';
    UPDATE public.poker_states
    SET
      dealer_draw_revealed = true,
      dealer_draw_tied_ids = tied,
      dealer_draw_winner_id = NULL,
      dealer_draw_stage_at = now(),
      last_event = ev_text,
      event_log = public.poker_append_event(event_log, ev_text),
      updated_at = now()
    WHERE lobby_id = p_room;
  END IF;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.poker_dealer_draw_tiebreak_internal(p_room uuid)
RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
  g public.poker_states;
  d integer[];
  uid uuid;
  card_id integer;
  new_dealt jsonb := '{}'::jsonb;
  next_round integer;
  ev_text text;
BEGIN
  SELECT * INTO g FROM public.poker_states WHERE lobby_id = p_room;
  IF g.lobby_id IS NULL
    OR g.phase <> 'dealer_draw'
    OR NOT g.dealer_draw_revealed
    OR g.dealer_draw_winner_id IS NOT NULL
    OR cardinality(g.dealer_draw_tied_ids) < 2
  THEN
    RETURN false;
  END IF;

  d := g.deck;
  IF cardinality(d) < cardinality(g.dealer_draw_tied_ids) THEN
    SELECT array_agg(v ORDER BY gen_random_uuid()) INTO d FROM generate_series(0, 51) v;
  END IF;

  -- Deal 1 new closed card EXCLUSIVELY to tied players
  FOREACH uid IN ARRAY g.dealer_draw_tied_ids LOOP
    card_id := d[1];
    d := d[2:cardinality(d)];
    new_dealt := new_dealt || jsonb_build_object(uid::text, card_id);
  END LOOP;

  next_round := g.dealer_draw_round + 1;
  ev_text := 'Desempate do Dealer (Rodada ' || next_round || ') — distribuindo novas cartas…';

  UPDATE public.poker_states
  SET
    deck = d,
    dealer_draw_round = next_round,
    dealer_draw_participants = g.dealer_draw_tied_ids,
    dealer_draw_prev_cards = coalesce(g.dealer_draw_prev_cards, '{}'::jsonb) || coalesce(g.dealer_draw_cards, '{}'::jsonb),
    dealer_draw_cards = new_dealt,
    dealer_draw_revealed = false,
    dealer_draw_tied_ids = '{}',
    dealer_draw_stage_at = now(),
    last_event = ev_text,
    event_log = public.poker_append_event(event_log, ev_text),
    updated_at = now()
  WHERE lobby_id = p_room;

  RETURN true;
END;
$$;

DROP FUNCTION IF EXISTS public.poker_deal_hand(uuid);

CREATE OR REPLACE FUNCTION public.poker_deal_hand(
  p_room uuid,
  p_fixed_dealer_seat integer DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
  pl public.poker_lobbies;
  g public.poker_states;
  eligible_seats integer[];
  eligible_cnt integer;
  new_dealer_seat integer;
  sb_seat integer;
  bb_seat integer;
  first_act_seat integer;
  sb_uid uuid;
  bb_uid uuid;
  first_act_uid uuid;
  d integer[];
  m record;
  sb_post integer;
  bb_post integer;
  can_act_cnt integer;
  pending_to_call integer;
  next_hand_num integer;
  ev_text text;
BEGIN
  SELECT * INTO pl FROM public.poker_lobbies WHERE id = p_room FOR UPDATE;
  IF pl.id IS NULL THEN
    RETURN false;
  END IF;
  SELECT * INTO g FROM public.poker_states WHERE lobby_id = p_room;

  -- Remove departed players who are no longer present and mark busted players as spectators
  DELETE FROM public.poker_members
  WHERE lobby_id = p_room AND (abandoned OR (left_at IS NOT NULL AND left_at <= now() - interval '10 seconds'));

  UPDATE public.poker_members
  SET spectating = true, waiting_next_hand = false, hand = '{}', round_bet = 0, hand_bet = 0, folded = false, all_in = false, acted = false, last_action = NULL, last_action_amount = NULL
  WHERE lobby_id = p_room AND chips <= 0;

  UPDATE public.poker_members
  SET waiting_next_hand = false
  WHERE lobby_id = p_room AND NOT abandoned AND left_at IS NULL AND NOT spectating AND chips > 0;

  SELECT array_agg(seat ORDER BY seat) INTO eligible_seats
  FROM public.poker_members
  WHERE lobby_id = p_room
    AND NOT abandoned
    AND left_at IS NULL
    AND NOT spectating
    AND chips > 0;

  eligible_cnt := coalesce(cardinality(eligible_seats), 0);
  IF eligible_cnt < 2 THEN
    IF g.hand_number = 0 THEN
      UPDATE public.poker_states
      SET
        phase = 'waiting',
        dealer_draw_done = false,
        dealer_draw_participants = '{}',
        dealer_draw_cards = '{}'::jsonb,
        dealer_draw_prev_cards = '{}'::jsonb,
        dealer_draw_revealed = false,
        dealer_draw_tied_ids = '{}',
        dealer_draw_winner_id = NULL,
        dealer_draw_stage_at = NULL,
        dealer_seat = NULL,
        updated_at = now()
      WHERE lobby_id = p_room;
    END IF;
    UPDATE public.poker_lobbies
    SET status = CASE WHEN g.hand_number > 0 THEN 'finished' ELSE 'waiting' END,
        revision = revision + 1
    WHERE id = p_room;
    RETURN false;
  END IF;

  -- Rotate dealer button clockwise (or keep fixed seat chosen by initial Dealer Draw on Hand #1)
  IF p_fixed_dealer_seat IS NOT NULL AND p_fixed_dealer_seat = ANY(eligible_seats) THEN
    new_dealer_seat := p_fixed_dealer_seat;
  ELSIF g.dealer_seat IS NULL THEN
    new_dealer_seat := eligible_seats[1];
  ELSE
    SELECT s INTO new_dealer_seat
    FROM unnest(eligible_seats) s
    WHERE s > g.dealer_seat
    ORDER BY s ASC
    LIMIT 1;
    IF new_dealer_seat IS NULL THEN
      new_dealer_seat := eligible_seats[1];
    END IF;
  END IF;

  -- Blinds positioning: Heads-up (2 players) vs 3-6 players
  IF eligible_cnt = 2 THEN
    sb_seat := new_dealer_seat;
    SELECT s INTO bb_seat FROM unnest(eligible_seats) s WHERE s <> new_dealer_seat LIMIT 1;
  ELSE
    SELECT s INTO sb_seat
    FROM unnest(eligible_seats) s
    ORDER BY ((s - new_dealer_seat - 1 + pl.capacity * 2) % pl.capacity) ASC
    LIMIT 1;

    SELECT s INTO bb_seat
    FROM unnest(eligible_seats) s
    ORDER BY ((s - sb_seat - 1 + pl.capacity * 2) % pl.capacity) ASC
    LIMIT 1;
  END IF;

  SELECT user_id INTO sb_uid FROM public.poker_members WHERE lobby_id = p_room AND seat = sb_seat;
  SELECT user_id INTO bb_uid FROM public.poker_members WHERE lobby_id = p_room AND seat = bb_seat;

  -- Securely shuffle standard 52-card deck (0..51, no jokers)
  SELECT array_agg(v ORDER BY gen_random_uuid()) INTO d FROM generate_series(0, 51) v;

  -- Reset member state and deal 2 unique cards to each eligible player
  UPDATE public.poker_members
  SET
    hand = '{}',
    round_bet = 0,
    hand_bet = 0,
    folded = false,
    all_in = false,
    acted = false,
    last_action = NULL,
    last_action_amount = NULL
  WHERE lobby_id = p_room;

  FOR m IN
    SELECT user_id, seat
    FROM public.poker_members
    WHERE lobby_id = p_room AND seat = ANY(eligible_seats)
    ORDER BY ((seat - new_dealer_seat - 1 + pl.capacity * 2) % pl.capacity) ASC
  LOOP
    UPDATE public.poker_members
    SET hand = d[1:2]
    WHERE lobby_id = p_room AND user_id = m.user_id;
    d := d[3:cardinality(d)];
  END LOOP;

  -- Post Small Blind
  SELECT LEAST(chips, pl.small_blind) INTO sb_post
  FROM public.poker_members WHERE lobby_id = p_room AND user_id = sb_uid;

  UPDATE public.poker_members
  SET
    chips = chips - sb_post,
    round_bet = sb_post,
    hand_bet = sb_post,
    all_in = (chips - sb_post = 0),
    last_action = CASE WHEN chips - sb_post = 0 THEN 'all_in' ELSE 'sb' END,
    last_action_amount = sb_post
  WHERE lobby_id = p_room AND user_id = sb_uid;

  -- Post Big Blind
  SELECT LEAST(chips, pl.big_blind) INTO bb_post
  FROM public.poker_members WHERE lobby_id = p_room AND user_id = bb_uid;

  UPDATE public.poker_members
  SET
    chips = chips - bb_post,
    round_bet = bb_post,
    hand_bet = bb_post,
    all_in = (chips - bb_post = 0),
    last_action = CASE WHEN chips - bb_post = 0 THEN 'all_in' ELSE 'bb' END,
    last_action_amount = bb_post
  WHERE lobby_id = p_room AND user_id = bb_uid;

  -- Determine first player to act pre-flop
  SELECT count(*)::int INTO can_act_cnt
  FROM public.poker_members
  WHERE lobby_id = p_room
    AND seat = ANY(eligible_seats)
    AND NOT all_in
    AND chips > 0;

  SELECT count(*)::int INTO pending_to_call
  FROM public.poker_members
  WHERE lobby_id = p_room
    AND seat = ANY(eligible_seats)
    AND NOT all_in
    AND chips > 0
    AND round_bet < GREATEST(sb_post, bb_post);

  IF can_act_cnt >= 2 OR (can_act_cnt = 1 AND pending_to_call > 0) THEN
    IF eligible_cnt = 2 THEN
      -- Heads-up pre-flop: Dealer/SB acts first (or whoever still has a bet to call)
      SELECT user_id INTO first_act_uid
      FROM public.poker_members
      WHERE lobby_id = p_room
        AND seat = ANY(eligible_seats)
        AND NOT all_in
      ORDER BY (user_id = sb_uid) DESC, seat ASC
      LIMIT 1;
    ELSE
      -- 3+ players pre-flop: first active player clockwise after BB
      SELECT user_id INTO first_act_uid
      FROM public.poker_members
      WHERE lobby_id = p_room
        AND seat = ANY(eligible_seats)
        AND NOT all_in
      ORDER BY ((seat - bb_seat - 1 + pl.capacity * 2) % pl.capacity) ASC
      LIMIT 1;
    END IF;
  ELSE
    first_act_uid := NULL;
  END IF;

  next_hand_num := coalesce(g.hand_number, 0) + 1;
  ev_text := 'Mão #' || next_hand_num || ' iniciada · Blinds ' || pl.small_blind || '/' || pl.big_blind;

  UPDATE public.poker_states
  SET
    hand_number = next_hand_num,
    phase = 'preflop',
    deck = d,
    community = '{}',
    pot = sb_post + bb_post,
    side_pots = public.poker_build_side_pots(p_room, false),
    current_bet = GREATEST(sb_post, bb_post),
    min_raise = pl.big_blind,
    dealer_seat = new_dealer_seat,
    sb_user_id = sb_uid,
    bb_user_id = bb_uid,
    turn_id = first_act_uid,
    dealer_draw_done = true,
    dealer_draw_cards = '{}'::jsonb,
    dealer_draw_prev_cards = '{}'::jsonb,
    dealer_draw_participants = '{}',
    dealer_draw_tied_ids = '{}',
    dealer_draw_stage_at = NULL,
    last_event = ev_text,
    event_log = jsonb_build_array(jsonb_build_object('text', ev_text, 'at', now())),
    showdown_result = NULL,
    hand_ended_at = NULL,
    updated_at = now()
  WHERE lobby_id = p_room;

  UPDATE public.poker_lobbies
  SET
    status = 'playing',
    player_count = (
      SELECT count(*)::int FROM public.poker_members
      WHERE lobby_id = p_room AND NOT abandoned AND left_at IS NULL
    ),
    empty_since = NULL,
    revision = revision + 1
  WHERE id = p_room;

  -- If nobody has a live betting decision (everyone all-in from blinds), auto-runout immediately!
  IF first_act_uid IS NULL THEN
    UPDATE public.poker_states
    SET
      community = deck[1:5],
      deck = deck[6:cardinality(deck)]
    WHERE lobby_id = p_room;
    PERFORM public.poker_settle_showdown(p_room, 'showdown');
  END IF;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.poker_advance_after_action(
  p_room uuid,
  p_actor_seat integer
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  pl public.poker_lobbies;
  g public.poker_states;
  contenders integer;
  pending_actors integer;
  can_act_cnt integer;
  next_uid uuid;
  new_comm integer[];
  new_deck integer[];
  needed integer;
  next_phase text;
  phase_ev text;
BEGIN
  SELECT * INTO pl FROM public.poker_lobbies WHERE id = p_room;
  SELECT * INTO g FROM public.poker_states WHERE lobby_id = p_room;

  UPDATE public.poker_states
  SET side_pots = public.poker_build_side_pots(p_room, false)
  WHERE lobby_id = p_room;

  -- 1. Check fold victory (only 1 non-folded contender left)
  SELECT count(*)::int INTO contenders
  FROM public.poker_members
  WHERE lobby_id = p_room
    AND NOT abandoned
    AND NOT spectating
    AND NOT waiting_next_hand
    AND NOT folded;

  IF contenders <= 1 THEN
    PERFORM public.poker_settle_showdown(p_room, 'fold');
    RETURN;
  END IF;

  -- 2. Check if any active non-all-in player still needs to act in this street
  SELECT count(*)::int INTO pending_actors
  FROM public.poker_members
  WHERE lobby_id = p_room
    AND NOT abandoned
    AND NOT spectating
    AND NOT waiting_next_hand
    AND NOT folded
    AND NOT all_in
    AND (NOT acted OR round_bet < g.current_bet);

  IF pending_actors > 0 THEN
    SELECT user_id INTO next_uid
    FROM public.poker_members
    WHERE lobby_id = p_room
      AND NOT abandoned
      AND NOT spectating
      AND NOT waiting_next_hand
      AND NOT folded
      AND NOT all_in
      AND (NOT acted OR round_bet < g.current_bet)
    ORDER BY ((seat - p_actor_seat - 1 + pl.capacity * 2) % pl.capacity) ASC
    LIMIT 1;

    UPDATE public.poker_states
    SET turn_id = next_uid, updated_at = now()
    WHERE lobby_id = p_room;
    RETURN;
  END IF;

  -- 3. Betting street is complete! Count players who can still bet on future streets
  SELECT count(*)::int INTO can_act_cnt
  FROM public.poker_members
  WHERE lobby_id = p_room
    AND NOT abandoned
    AND NOT spectating
    AND NOT waiting_next_hand
    AND NOT folded
    AND NOT all_in
    AND chips > 0;

  -- If river finished OR all-in runout (<= 1 player with chips left), reveal remaining community & Showdown!
  IF g.phase = 'river' OR can_act_cnt <= 1 THEN
    needed := GREATEST(0, 5 - cardinality(g.community));
    IF needed > 0 THEN
      new_comm := g.community || g.deck[1:needed];
      new_deck := g.deck[(needed + 1):cardinality(g.deck)];
      UPDATE public.poker_states
      SET
        community = new_comm,
        deck = new_deck,
        last_event = 'All-in! Revelando cartas comunitárias restantes…',
        event_log = public.poker_append_event(event_log, 'All-in! Revelando cartas comunitárias restantes…')
      WHERE lobby_id = p_room;
    END IF;
    PERFORM public.poker_settle_showdown(p_room, 'showdown');
    RETURN;
  END IF;

  -- 4. Advance to next street (Flop, Turn, or River)
  IF g.phase = 'preflop' THEN
    next_phase := 'flop';
    new_comm := g.community || g.deck[1:3];
    new_deck := g.deck[4:cardinality(g.deck)];
    phase_ev := 'Flop revelado';
  ELSIF g.phase = 'flop' THEN
    next_phase := 'turn';
    new_comm := g.community || g.deck[1:1];
    new_deck := g.deck[2:cardinality(g.deck)];
    phase_ev := 'Turn revelado';
  ELSE
    next_phase := 'river';
    new_comm := g.community || g.deck[1:1];
    new_deck := g.deck[2:cardinality(g.deck)];
    phase_ev := 'River revelado';
  END IF;

  UPDATE public.poker_members
  SET
    round_bet = 0,
    acted = false,
    last_action = CASE WHEN folded THEN 'fold' WHEN all_in THEN 'all_in' ELSE NULL END,
    last_action_amount = NULL
  WHERE lobby_id = p_room;

  -- Post-flop first to act: first active non-all-in player clockwise from dealer
  SELECT user_id INTO next_uid
  FROM public.poker_members
  WHERE lobby_id = p_room
    AND NOT abandoned
    AND NOT spectating
    AND NOT waiting_next_hand
    AND NOT folded
    AND NOT all_in
    AND chips > 0
  ORDER BY ((seat - coalesce(g.dealer_seat, 0) - 1 + pl.capacity * 2) % pl.capacity) ASC
  LIMIT 1;

  UPDATE public.poker_states
  SET
    phase = next_phase,
    deck = new_deck,
    community = new_comm,
    current_bet = 0,
    min_raise = pl.big_blind,
    turn_id = next_uid,
    last_event = phase_ev,
    event_log = public.poker_append_event(event_log, phase_ev),
    updated_at = now()
  WHERE lobby_id = p_room;
END;
$$;

CREATE OR REPLACE FUNCTION public.poker_sync_room(p_room uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  pl public.poker_lobbies;
  g public.poker_states;
  actor public.poker_members;
  present_cnt integer;
  next_host uuid;
  to_call integer;
  ev_text text;
BEGIN
  SELECT * INTO pl FROM public.poker_lobbies WHERE id = p_room FOR UPDATE;
  IF pl.id IS NULL THEN
    RETURN;
  END IF;
  SELECT * INTO g FROM public.poker_states WHERE lobby_id = p_room;

  -- Mark silently disconnected players (>20s without heartbeat)
  UPDATE public.poker_members
  SET left_at = now()
  WHERE lobby_id = p_room
    AND NOT abandoned
    AND left_at IS NULL
    AND last_seen_at <= now() - interval '20 seconds';

  IF pl.status = 'playing' AND g.lobby_id IS NOT NULL THEN
    -- Handle Dealer Draw stage progression automatically on server polls
    IF g.phase = 'dealer_draw' THEN
      IF NOT g.dealer_draw_revealed AND g.dealer_draw_stage_at IS NOT NULL AND g.dealer_draw_stage_at <= now() - interval '1.5 seconds' THEN
        IF public.poker_dealer_draw_reveal_internal(p_room) THEN
          UPDATE public.poker_lobbies SET revision = revision + 1 WHERE id = p_room;
          SELECT * INTO g FROM public.poker_states WHERE lobby_id = p_room;
        END IF;
      ELSIF g.dealer_draw_revealed
        AND g.dealer_draw_winner_id IS NULL
        AND cardinality(g.dealer_draw_tied_ids) >= 2
        AND g.dealer_draw_stage_at IS NOT NULL
        AND g.dealer_draw_stage_at <= now() - interval '2.5 seconds'
      THEN
        IF public.poker_dealer_draw_tiebreak_internal(p_room) THEN
          UPDATE public.poker_lobbies SET revision = revision + 1 WHERE id = p_room;
          SELECT * INTO g FROM public.poker_states WHERE lobby_id = p_room;
        END IF;
      ELSIF g.dealer_draw_revealed
        AND g.dealer_draw_winner_id IS NOT NULL
        AND g.dealer_draw_stage_at IS NOT NULL
        AND g.dealer_draw_stage_at <= now() - interval '3.5 seconds'
      THEN
        PERFORM public.poker_deal_hand(p_room, g.dealer_seat);
        SELECT * INTO g FROM public.poker_states WHERE lobby_id = p_room;
      END IF;
    END IF;

    -- Auto-fold or auto-check when active player timed out (>20s) or left >10s ago
    IF g.phase IN ('preflop', 'flop', 'turn', 'river') AND g.turn_id IS NOT NULL THEN
      SELECT * INTO actor
      FROM public.poker_members
      WHERE lobby_id = p_room AND user_id = g.turn_id;

      IF actor.user_id IS NOT NULL AND (
        g.updated_at <= now() - interval '20 seconds'
        OR (actor.left_at IS NOT NULL AND actor.left_at <= now() - interval '10 seconds')
      ) THEN
        to_call := GREATEST(0, g.current_bet - actor.round_bet);
        IF to_call = 0 AND actor.left_at IS NULL THEN
          UPDATE public.poker_members
          SET acted = true, last_action = 'check', last_action_amount = NULL
          WHERE lobby_id = p_room AND user_id = actor.user_id;
          ev_text := actor.player_name || ' passou automaticamente (tempo esgotado)';
        ELSE
          UPDATE public.poker_members
          SET folded = true, acted = true, last_action = 'fold', last_action_amount = NULL
          WHERE lobby_id = p_room AND user_id = actor.user_id;
          ev_text := actor.player_name || ' desistiu automaticamente';
        END IF;

        UPDATE public.poker_states
        SET last_event = ev_text, event_log = public.poker_append_event(event_log, ev_text)
        WHERE lobby_id = p_room;

        PERFORM public.poker_advance_after_action(p_room, actor.seat);
        UPDATE public.poker_lobbies SET revision = revision + 1 WHERE id = p_room;
        SELECT * INTO g FROM public.poker_states WHERE lobby_id = p_room;
      END IF;
    END IF;

    -- Auto-start next hand 7s after Showdown ended
    IF g.phase = 'showdown' AND g.hand_ended_at IS NOT NULL AND g.hand_ended_at <= now() - interval '7 seconds' THEN
      PERFORM public.poker_deal_hand(p_room);
    END IF;
  ELSE
    DELETE FROM public.poker_members
    WHERE lobby_id = p_room
      AND left_at IS NOT NULL
      AND left_at <= now() - interval '10 seconds';
  END IF;

  SELECT count(*)::int INTO present_cnt
  FROM public.poker_members
  WHERE lobby_id = p_room
    AND NOT abandoned
    AND left_at IS NULL
    AND last_seen_at > now() - interval '30 seconds';

  -- Queued players (waiting_next_hand) or disqualified spectators must never hold a table open alone
  IF present_cnt = 0 OR NOT EXISTS (
    SELECT 1
    FROM public.poker_members
    WHERE lobby_id = p_room
      AND NOT abandoned
      AND left_at IS NULL
      AND NOT waiting_next_hand
      AND NOT spectating
      AND last_seen_at > now() - interval '30 seconds'
  ) THEN
    DELETE FROM public.poker_lobbies WHERE id = p_room;
    RETURN;
  END IF;

  SELECT * INTO pl FROM public.poker_lobbies WHERE id = p_room;
  IF present_cnt <> pl.player_count THEN
    SELECT user_id INTO next_host
    FROM public.poker_members
    WHERE lobby_id = p_room AND NOT abandoned AND left_at IS NULL
    ORDER BY (user_id = pl.host_id) DESC, seat ASC
    LIMIT 1;

    UPDATE public.poker_lobbies
    SET player_count = present_cnt, host_id = next_host, revision = revision + 1
    WHERE id = p_room;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.poker_cleanup_empty_lobbies()
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  removed integer;
BEGIN
  DELETE FROM public.poker_lobbies l
  WHERE l.player_count = 0
    OR NOT EXISTS (
      SELECT 1
      FROM public.poker_members m
      WHERE m.lobby_id = l.id
        AND NOT m.abandoned
        AND m.left_at IS NULL
        AND NOT m.waiting_next_hand
        AND NOT m.spectating
        AND m.last_seen_at > now() - interval '30 seconds'
    )
    OR (
      l.status = 'finished'
      AND EXISTS (
        SELECT 1
        FROM public.poker_states g
        WHERE g.lobby_id = l.id
          AND g.updated_at <= now() - interval '5 minutes'
      )
    );
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$;

CREATE OR REPLACE FUNCTION public.poker_action(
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
  pl public.poker_lobbies;
  g public.poker_states;
  p public.poker_members;
  v_action text := p_action;
  v_room uuid := p_room;
  v_name text;
  v_room_name text;
  v_capacity integer;
  v_starting_chips integer;
  v_small_blind integer;
  v_big_blind integer;
  v_seat integer;
  v_waiting boolean;
  new_count integer;
  next_host uuid;
  to_call integer;
  paid integer;
  target_bet integer;
  min_target integer;
  max_target integer;
  raise_diff integer;
  ev_text text;
  eligible_cnt integer;
BEGIN
  PERFORM public.poker_cleanup_empty_lobbies();

  IF p_player_id IS NULL OR p_player_secret IS NULL THEN
    RAISE EXCEPTION 'Informe seu nome para jogar.';
  END IF;

  IF v_action = 'create' THEN
    v_room_name := trim(coalesce(p_payload->>'name', ''));
    v_capacity := coalesce((p_payload->>'capacity')::int, 6);
    v_starting_chips := coalesce((p_payload->>'starting_chips')::int, 1000);
    v_small_blind := coalesce((p_payload->>'small_blind')::int, 10);
    v_big_blind := coalesce((p_payload->>'big_blind')::int, 20);

    IF length(v_room_name) < 3 OR length(v_room_name) > 50 THEN
      RAISE EXCEPTION 'O nome da mesa deve ter entre 3 e 50 caracteres.';
    END IF;
    IF v_capacity < 2 OR v_capacity > 9 THEN
      RAISE EXCEPTION 'A mesa de Poker deve ter entre 2 e 9 jogadores.';
    END IF;
    IF v_starting_chips < 100 OR v_starting_chips > 1000000 THEN
      RAISE EXCEPTION 'As fichas iniciais devem estar entre 100 e 1.000.000.';
    END IF;
    IF v_small_blind < 1 OR v_big_blind < v_small_blind * 2 THEN
      RAISE EXCEPTION 'O Big Blind deve ser pelo menos o dobro do Small Blind.';
    END IF;
    IF v_big_blind > v_starting_chips / 2 THEN
      RAISE EXCEPTION 'O Big Blind não pode ultrapassar metade das fichas iniciais.';
    END IF;

    INSERT INTO public.poker_lobbies(name, host_id, capacity, starting_chips, small_blind, big_blind, private)
    VALUES (
      v_room_name,
      p_player_id,
      v_capacity,
      v_starting_chips,
      v_small_blind,
      v_big_blind,
      coalesce((p_payload->>'private')::boolean, false)
    )
    RETURNING * INTO pl;

    INSERT INTO public.poker_states(lobby_id, invite, min_raise)
    VALUES (
      pl.id,
      upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
      v_big_blind
    );

    v_room := pl.id;
    v_action := 'join';
  ELSIF v_action = 'invite' THEN
    SELECT lobby_id INTO v_room
    FROM public.poker_states
    WHERE invite = upper(trim(coalesce(p_payload->>'code', '')));
    IF v_room IS NULL THEN
      RAISE EXCEPTION 'Código de convite não encontrado.';
    END IF;
    v_action := 'join';
  END IF;

  IF p_action NOT IN ('create', 'timeout') THEN
    PERFORM public.poker_sync_room(v_room);
  END IF;

  SELECT * INTO pl FROM public.poker_lobbies WHERE id = v_room FOR UPDATE;
  IF pl.id IS NULL THEN
    RAISE EXCEPTION 'Mesa de Poker não encontrada ou expirada.';
  END IF;
  SELECT * INTO g FROM public.poker_states WHERE lobby_id = v_room;
  SELECT * INTO p FROM public.poker_members WHERE lobby_id = v_room AND user_id = p_player_id;

  IF v_action = 'join' THEN
    v_name := trim(coalesce(p_payload->>'player_name', ''));
    IF p.user_id IS NOT NULL THEN
      IF p.player_secret <> p_player_secret THEN
        RAISE EXCEPTION 'Identificação inválida para esta mesa.';
      END IF;
      IF NOT p.abandoned THEN
        UPDATE public.poker_members
        SET
          left_at = NULL,
          last_seen_at = now(),
          player_name = CASE WHEN length(v_name) BETWEEN 2 AND 24 THEN v_name ELSE player_name END
        WHERE lobby_id = v_room AND user_id = p_player_id;

        SELECT count(*)::int INTO new_count
        FROM public.poker_members
        WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL;

        UPDATE public.poker_lobbies
        SET player_count = new_count, empty_since = NULL, revision = revision + 1
        WHERE id = v_room;
        RETURN v_room;
      END IF;
    END IF;

    IF length(v_name) < 2 OR length(v_name) > 24 THEN
      RAISE EXCEPTION 'Digite um nome entre 2 e 24 caracteres.';
    END IF;
    IF pl.private AND pl.host_id <> p_player_id AND coalesce(upper(trim(p_payload->>'code')), '') <> coalesce(g.invite, '') THEN
      RAISE EXCEPTION 'Esta mesa exige um código de convite.';
    END IF;
    IF pl.status NOT IN ('waiting', 'playing') THEN
      RAISE EXCEPTION 'Esta partida de Poker já foi encerrada.';
    END IF;

    v_waiting := (pl.status = 'playing' AND g.phase IN ('dealer_draw', 'preflop', 'flop', 'turn', 'river'));

    -- Free seats held by abandoned players that have no active chips in the pot (or outside an active hand)
    DELETE FROM public.poker_members
    WHERE lobby_id = v_room
      AND abandoned
      AND (hand_bet = 0 OR pl.status = 'waiting' OR g.phase IN ('waiting', 'showdown', 'dealer_draw'));

    -- If this player previously abandoned and their row still exists in this hand (had pot contribution), reactivate cleanly for next hand
    IF EXISTS (
      SELECT 1 FROM public.poker_members
      WHERE lobby_id = v_room AND user_id = p_player_id AND abandoned
    ) THEN
      UPDATE public.poker_members
      SET
        player_name = v_name,
        player_secret = p_player_secret,
        chips = pl.starting_chips,
        hand = '{}',
        round_bet = 0,
        folded = v_waiting,
        all_in = false,
        acted = v_waiting,
        spectating = false,
        waiting_next_hand = v_waiting,
        abandoned = false,
        left_at = NULL,
        last_seen_at = now(),
        last_action = NULL,
        last_action_amount = NULL
      WHERE lobby_id = v_room AND user_id = p_player_id;
    ELSE
      SELECT min(s) INTO v_seat
      FROM generate_series(0, pl.capacity - 1) s
      WHERE NOT EXISTS (
        SELECT 1 FROM public.poker_members WHERE lobby_id = v_room AND seat = s
      );
      IF v_seat IS NULL THEN
        RAISE EXCEPTION 'A mesa está cheia.';
      END IF;

      INSERT INTO public.poker_members(
        lobby_id, user_id, player_name, player_secret, seat, chips, waiting_next_hand
      )
      VALUES (
        v_room, p_player_id, v_name, p_player_secret, v_seat, pl.starting_chips, v_waiting
      );
    END IF;

    SELECT count(*)::int INTO new_count
    FROM public.poker_members
    WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL;

    UPDATE public.poker_lobbies
    SET
      player_count = new_count,
      host_id = coalesce(host_id, p_player_id),
      empty_since = NULL,
      revision = revision + 1
    WHERE id = v_room;

    RETURN v_room;
  END IF;

  IF p.user_id IS NULL OR p.player_secret <> p_player_secret OR p.abandoned THEN
    RAISE EXCEPTION 'Você não participa desta mesa.';
  END IF;

  UPDATE public.poker_members
  SET last_seen_at = now(), left_at = NULL
  WHERE lobby_id = v_room AND user_id = p_player_id;

  IF v_action = 'start' THEN
    IF pl.host_id <> p_player_id OR pl.status <> 'waiting' THEN
      RAISE EXCEPTION 'Apenas o anfitrião pode iniciar a mesa de Poker.';
    END IF;
    SELECT count(*)::int INTO eligible_cnt
    FROM public.poker_members
    WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL AND chips > 0;
    IF eligible_cnt < 2 THEN
      RAISE EXCEPTION 'É necessário pelo menos 2 jogadores para começar.';
    END IF;
    IF NOT g.dealer_draw_done THEN
      PERFORM public.poker_start_dealer_draw(v_room);
    ELSE
      PERFORM public.poker_deal_hand(v_room);
    END IF;
    RETURN v_room;
  END IF;

  IF v_action = 'dealer_draw_reveal' THEN
    IF pl.status = 'playing' AND g.phase = 'dealer_draw' THEN
      IF public.poker_dealer_draw_reveal_internal(v_room) THEN
        UPDATE public.poker_lobbies SET revision = revision + 1 WHERE id = v_room;
      END IF;
    END IF;
    RETURN v_room;
  END IF;

  IF v_action = 'dealer_draw_tiebreak' THEN
    IF pl.status = 'playing' AND g.phase = 'dealer_draw' THEN
      IF public.poker_dealer_draw_tiebreak_internal(v_room) THEN
        UPDATE public.poker_lobbies SET revision = revision + 1 WHERE id = v_room;
      END IF;
    END IF;
    RETURN v_room;
  END IF;

  IF v_action = 'begin_after_dealer_draw' THEN
    IF pl.status = 'playing' AND g.phase = 'dealer_draw' AND g.dealer_draw_winner_id IS NOT NULL THEN
      PERFORM public.poker_deal_hand(v_room, g.dealer_seat);
    END IF;
    RETURN v_room;
  END IF;

  IF v_action = 'next_hand' THEN
    IF pl.status <> 'playing' OR g.phase <> 'showdown' THEN
      RAISE EXCEPTION 'Aguarde o fim da mão atual.';
    END IF;
    PERFORM public.poker_deal_hand(v_room);
    RETURN v_room;
  END IF;

  IF v_action = 'new_match' THEN
    IF pl.status <> 'finished' THEN
      RAISE EXCEPTION 'A partida atual ainda está em andamento.';
    END IF;
    DELETE FROM public.poker_members WHERE lobby_id = v_room AND (abandoned OR left_at IS NOT NULL);
    UPDATE public.poker_members
    SET
      chips = pl.starting_chips,
      hand = '{}',
      round_bet = 0,
      hand_bet = 0,
      folded = false,
      all_in = false,
      acted = false,
      spectating = false,
      waiting_next_hand = false,
      last_action = NULL,
      last_action_amount = NULL
    WHERE lobby_id = v_room;

    UPDATE public.poker_states
    SET hand_number = 0, dealer_seat = NULL, showdown_result = NULL, hand_ended_at = NULL
    WHERE lobby_id = v_room;

    PERFORM public.poker_deal_hand(v_room);
    RETURN v_room;
  END IF;

  IF v_action = 'leave' THEN
    IF pl.status IN ('waiting', 'finished') OR p.spectating OR p.waiting_next_hand OR p.folded OR g.phase IN ('showdown', 'dealer_draw') THEN
      DELETE FROM public.poker_members WHERE lobby_id = v_room AND user_id = p_player_id;
    ELSE
      -- Leaving mid-hand while holding live cards: mark folded immediately if it's their turn, or set left_at
      UPDATE public.poker_members
      SET folded = true, acted = true, abandoned = true, left_at = now(), last_action = 'fold', last_action_amount = NULL
      WHERE lobby_id = v_room AND user_id = p_player_id;

      ev_text := p.player_name || ' abandonou a mesa';
      UPDATE public.poker_states
      SET last_event = ev_text, event_log = public.poker_append_event(event_log, ev_text)
      WHERE lobby_id = v_room;

      IF g.turn_id = p_player_id THEN
        PERFORM public.poker_advance_after_action(v_room, p.seat);
      ELSE
        -- Even if it wasn't their turn, check if only 1 contender remains!
        IF (
          SELECT count(*) FROM public.poker_members
          WHERE lobby_id = v_room AND NOT abandoned AND NOT spectating AND NOT waiting_next_hand AND NOT folded
        ) <= 1 THEN
          PERFORM public.poker_settle_showdown(v_room, 'fold');
        END IF;
      END IF;
    END IF;

    SELECT count(*)::int INTO new_count
    FROM public.poker_members
    WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL;

    IF new_count = 0 OR NOT EXISTS (
      SELECT 1
      FROM public.poker_members
      WHERE lobby_id = v_room
        AND NOT abandoned
        AND left_at IS NULL
        AND NOT waiting_next_hand
        AND NOT spectating
    ) THEN
      DELETE FROM public.poker_lobbies WHERE id = v_room;
      RETURN NULL;
    END IF;

    SELECT user_id INTO next_host
    FROM public.poker_members
    WHERE lobby_id = v_room AND NOT abandoned AND left_at IS NULL
    ORDER BY (user_id = pl.host_id) DESC, seat ASC
    LIMIT 1;

    UPDATE public.poker_lobbies
    SET player_count = new_count, host_id = next_host, revision = revision + 1
    WHERE id = v_room;
    RETURN v_room;
  END IF;

  IF v_action = 'timeout' THEN
    PERFORM public.poker_sync_room(v_room);
    RETURN v_room;
  END IF;

  -- Betting actions require active playing phase and caller's turn
  IF pl.status <> 'playing' OR g.phase NOT IN ('preflop', 'flop', 'turn', 'river') THEN
    RAISE EXCEPTION 'Nenhuma rodada de apostas ativa no momento.';
  END IF;
  IF g.turn_id <> p_player_id THEN
    RAISE EXCEPTION 'Aguarde a sua vez de agir.';
  END IF;
  IF p.folded OR p.all_in OR p.spectating OR p.waiting_next_hand THEN
    RAISE EXCEPTION 'Você não pode agir nesta mão.';
  END IF;

  to_call := GREATEST(0, g.current_bet - p.round_bet);

  IF v_action = 'fold' THEN
    UPDATE public.poker_members
    SET folded = true, acted = true, last_action = 'fold', last_action_amount = NULL
    WHERE lobby_id = v_room AND user_id = p_player_id;
    ev_text := p.player_name || ' desistiu (Fold)';

  ELSIF v_action = 'check' THEN
    IF to_call > 0 THEN
      RAISE EXCEPTION 'Não é possível dar Check: faltam % fichas para pagar.', to_call;
    END IF;
    UPDATE public.poker_members
    SET acted = true, last_action = 'check', last_action_amount = NULL
    WHERE lobby_id = v_room AND user_id = p_player_id;
    ev_text := p.player_name || ' passou (Check)';

  ELSIF v_action = 'call' THEN
    IF to_call <= 0 THEN
      RAISE EXCEPTION 'Não há aposta pendente — use Check.';
    END IF;
    paid := LEAST(to_call, p.chips);
    UPDATE public.poker_members
    SET
      chips = chips - paid,
      round_bet = round_bet + paid,
      hand_bet = hand_bet + paid,
      all_in = (chips - paid = 0),
      acted = true,
      last_action = CASE WHEN chips - paid = 0 THEN 'all_in' ELSE 'call' END,
      last_action_amount = paid
    WHERE lobby_id = v_room AND user_id = p_player_id;

    UPDATE public.poker_states
    SET pot = pot + paid
    WHERE lobby_id = v_room;

    ev_text := CASE
      WHEN p.chips - paid = 0 THEN p.player_name || ' foi All-in pagando ' || paid || ' fichas'
      ELSE p.player_name || ' pagou ' || paid || ' fichas (Call)'
    END;

  ELSIF v_action IN ('bet', 'raise') THEN
    target_bet := coalesce((p_payload->>'amount')::int, 0);
    max_target := p.round_bet + p.chips;

    IF target_bet <= g.current_bet THEN
      RAISE EXCEPTION 'O valor da aposta deve ser maior que %.', g.current_bet;
    END IF;
    IF target_bet > max_target THEN
      RAISE EXCEPTION 'Você não possui fichas suficientes (máximo: %).', max_target;
    END IF;

    IF g.current_bet = 0 THEN
      min_target := LEAST(pl.big_blind, max_target);
    ELSE
      min_target := LEAST(g.current_bet + GREATEST(g.min_raise, pl.big_blind), max_target);
    END IF;

    IF target_bet < min_target AND target_bet < max_target THEN
      RAISE EXCEPTION 'Aposta mínima permitida nesta rodada: % fichas.', min_target;
    END IF;

    paid := target_bet - p.round_bet;
    raise_diff := target_bet - g.current_bet;

    UPDATE public.poker_members
    SET
      chips = chips - paid,
      round_bet = target_bet,
      hand_bet = hand_bet + paid,
      all_in = (chips - paid = 0),
      acted = true,
      last_action = CASE
        WHEN chips - paid = 0 THEN 'all_in'
        WHEN g.current_bet = 0 THEN 'bet'
        ELSE 'raise'
      END,
      last_action_amount = target_bet
    WHERE lobby_id = v_room AND user_id = p_player_id;

    -- Other active players must respond to the higher bet
    UPDATE public.poker_members
    SET acted = false
    WHERE lobby_id = v_room
      AND user_id <> p_player_id
      AND NOT folded
      AND NOT all_in
      AND NOT abandoned
      AND NOT spectating
      AND NOT waiting_next_hand;

    UPDATE public.poker_states
    SET
      pot = pot + paid,
      current_bet = target_bet,
      min_raise = CASE WHEN raise_diff >= min_raise THEN raise_diff ELSE min_raise END
    WHERE lobby_id = v_room;

    ev_text := CASE
      WHEN p.chips - paid = 0 THEN p.player_name || ' foi All-in (' || target_bet || ' fichas)!'
      WHEN g.current_bet = 0 THEN p.player_name || ' apostou ' || target_bet || ' fichas'
      ELSE p.player_name || ' aumentou para ' || target_bet || ' fichas'
    END;

  ELSIF v_action = 'all_in' THEN
    IF p.chips <= 0 THEN
      RAISE EXCEPTION 'Você não possui fichas restantes.';
    END IF;
    paid := p.chips;
    target_bet := p.round_bet + paid;

    UPDATE public.poker_members
    SET
      chips = 0,
      round_bet = target_bet,
      hand_bet = hand_bet + paid,
      all_in = true,
      acted = true,
      last_action = 'all_in',
      last_action_amount = target_bet
    WHERE lobby_id = v_room AND user_id = p_player_id;

    IF target_bet > g.current_bet THEN
      raise_diff := target_bet - g.current_bet;
      UPDATE public.poker_members
      SET acted = false
      WHERE lobby_id = v_room
        AND user_id <> p_player_id
        AND NOT folded
        AND NOT all_in
        AND NOT abandoned
        AND NOT spectating
        AND NOT waiting_next_hand
        AND (raise_diff >= g.min_raise OR round_bet < target_bet);

      UPDATE public.poker_states
      SET
        pot = pot + paid,
        current_bet = target_bet,
        min_raise = CASE WHEN raise_diff >= min_raise THEN raise_diff ELSE min_raise END
      WHERE lobby_id = v_room;
    ELSE
      UPDATE public.poker_states
      SET pot = pot + paid
      WHERE lobby_id = v_room;
    END IF;

    ev_text := p.player_name || ' foi All-in (' || paid || ' fichas)!';

  ELSE
    RAISE EXCEPTION 'Ação de Poker inválida.';
  END IF;

  UPDATE public.poker_states
  SET
    last_event = ev_text,
    event_log = public.poker_append_event(event_log, ev_text)
  WHERE lobby_id = v_room;

  PERFORM public.poker_advance_after_action(v_room, p.seat);

  UPDATE public.poker_lobbies
  SET revision = revision + 1
  WHERE id = v_room;

  RETURN v_room;
END;
$$;

CREATE OR REPLACE FUNCTION public.poker_room(
  p_room uuid,
  p_player_id uuid,
  p_player_secret uuid
)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  pl public.poker_lobbies;
  g public.poker_states;
  m public.poker_members;
  present_cnt integer;
  reveal_showdown boolean;
BEGIN
  PERFORM public.poker_sync_room(p_room);

  SELECT * INTO m
  FROM public.poker_members
  WHERE lobby_id = p_room AND user_id = p_player_id AND player_secret = p_player_secret;

  IF p_player_id IS NULL OR p_player_secret IS NULL OR m.user_id IS NULL THEN
    RAISE EXCEPTION 'Entre na mesa para visualizar a partida de Poker.';
  END IF;

  IF m.left_at IS NOT NULL THEN
    UPDATE public.poker_members
    SET left_at = NULL, last_seen_at = now()
    WHERE lobby_id = p_room AND user_id = p_player_id;

    SELECT count(*)::int INTO present_cnt
    FROM public.poker_members
    WHERE lobby_id = p_room AND NOT abandoned AND left_at IS NULL;

    UPDATE public.poker_lobbies
    SET player_count = present_cnt, empty_since = NULL, revision = revision + 1
    WHERE id = p_room;
  ELSIF m.last_seen_at < now() - interval '5 seconds' THEN
    UPDATE public.poker_members
    SET last_seen_at = now()
    WHERE lobby_id = p_room AND user_id = p_player_id;
  END IF;

  SELECT * INTO pl FROM public.poker_lobbies WHERE id = p_room;
  IF pl.id IS NULL THEN
    RAISE EXCEPTION 'Mesa de Poker não encontrada ou expirada.';
  END IF;
  SELECT * INTO g FROM public.poker_states WHERE lobby_id = p_room;

  reveal_showdown := (
    g.phase = 'showdown'
    AND coalesce(g.showdown_result->>'reason', '') = 'showdown'
  );

  RETURN jsonb_build_object(
    'lobby', to_jsonb(pl),
    'invite', CASE WHEN pl.host_id = p_player_id AND pl.private THEN g.invite ELSE NULL END,
    'hand_number', g.hand_number,
    'phase', g.phase,
    'community', to_jsonb(g.community),
    'pot', g.pot,
    'side_pots', g.side_pots,
    'current_bet', g.current_bet,
    'min_raise', g.min_raise,
    'dealer_seat', g.dealer_seat,
    'sb_user_id', g.sb_user_id,
    'bb_user_id', g.bb_user_id,
    'turn_id', g.turn_id,
    'dealer_draw_done', g.dealer_draw_done,
    'dealer_draw_round', g.dealer_draw_round,
    'dealer_draw_participants', to_jsonb(g.dealer_draw_participants),
    'dealer_draw_cards', CASE WHEN g.dealer_draw_revealed THEN g.dealer_draw_cards ELSE '{}'::jsonb END,
    'dealer_draw_prev_cards', g.dealer_draw_prev_cards,
    'dealer_draw_revealed', g.dealer_draw_revealed,
    'dealer_draw_tied_ids', to_jsonb(g.dealer_draw_tied_ids),
    'dealer_draw_winner_id', g.dealer_draw_winner_id,
    'dealer_draw_stage_at', g.dealer_draw_stage_at,
    'last_event', g.last_event,
    'event_log', g.event_log,
    'showdown_result', g.showdown_result,
    'hand_ended_at', g.hand_ended_at,
    'updated_at', g.updated_at,
    'server_now', now(),
    'players', (
      SELECT coalesce(
        jsonb_agg(
          jsonb_build_object(
            'user_id', user_id,
            'player_name', player_name,
            'seat', seat,
            'chips', chips,
            'card_count', cardinality(hand),
            'hand', CASE
              WHEN user_id = p_player_id OR (reveal_showdown AND NOT folded AND NOT spectating AND NOT waiting_next_hand)
              THEN to_jsonb(hand)
              ELSE '[]'::jsonb
            END,
            'round_bet', round_bet,
            'hand_bet', hand_bet,
            'folded', folded,
            'all_in', all_in,
            'acted', acted,
            'spectating', spectating,
            'waiting_next_hand', waiting_next_hand,
            'last_action', last_action,
            'last_action_amount', last_action_amount,
            'left_at', left_at,
            'abandoned', abandoned
          )
          ORDER BY seat
        ),
        '[]'::jsonb
      )
      FROM public.poker_members
      WHERE lobby_id = p_room
    )
  );
END;
$$;
