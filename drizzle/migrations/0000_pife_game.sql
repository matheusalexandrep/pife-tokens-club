CREATE TABLE public.wallets(user_id uuid PRIMARY KEY, balance integer NOT NULL DEFAULT 1000 CHECK(balance>=0));
GRANT SELECT ON public.wallets TO authenticated; GRANT ALL ON public.wallets TO service_role;
ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;
CREATE POLICY wallet_owner ON public.wallets FOR SELECT TO authenticated USING(user_id=(select auth.uid()));
CREATE TABLE public.lobbies(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL CHECK(length(name) BETWEEN 3 AND 50), host_id uuid, capacity integer NOT NULL CHECK(capacity BETWEEN 2 AND 4), entry integer NOT NULL CHECK(entry BETWEEN 0 AND 100000), initial_points integer NOT NULL DEFAULT 100 CHECK(initial_points BETWEEN 1 AND 100000), win_cards integer NOT NULL CHECK(win_cards IN(9,10)), private boolean NOT NULL DEFAULT false, status text NOT NULL DEFAULT 'waiting' CHECK(status IN('waiting','playing','finished')), player_count integer NOT NULL DEFAULT 0, revision integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT ON public.lobbies TO anon,authenticated; GRANT ALL ON public.lobbies TO service_role;
ALTER TABLE public.lobbies ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.lobby_members(lobby_id uuid REFERENCES public.lobbies(id) ON DELETE CASCADE, user_id uuid NOT NULL, seat integer NOT NULL, hand integer[] NOT NULL DEFAULT '{}', points integer NOT NULL, abandoned boolean NOT NULL DEFAULT false, PRIMARY KEY(lobby_id,user_id), UNIQUE(lobby_id,seat));
GRANT ALL ON public.lobby_members TO service_role;
ALTER TABLE public.lobby_members ENABLE ROW LEVEL SECURITY;
CREATE INDEX lobby_members_user_idx ON public.lobby_members(user_id,lobby_id);
CREATE INDEX lobbies_host_idx ON public.lobbies(host_id);
CREATE TABLE public.game_states(lobby_id uuid PRIMARY KEY REFERENCES public.lobbies(id) ON DELETE CASCADE, invite text UNIQUE, deck integer[] NOT NULL DEFAULT '{}', discard integer[] NOT NULL DEFAULT '{}', turn_id uuid, phase text NOT NULL DEFAULT 'draw', winner_id uuid, pot integer NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now(), revealed jsonb NOT NULL DEFAULT '[]');
GRANT ALL ON public.game_states TO service_role;
ALTER TABLE public.game_states ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.token_transactions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, lobby_id uuid REFERENCES public.lobbies(id), amount integer NOT NULL, kind text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT ON public.token_transactions TO authenticated; GRANT ALL ON public.token_transactions TO service_role;
ALTER TABLE public.token_transactions ENABLE ROW LEVEL SECURITY;
CREATE POLICY transaction_owner ON public.token_transactions FOR SELECT TO authenticated USING(user_id=(select auth.uid()));
CREATE INDEX transaction_user_idx ON public.token_transactions(user_id,created_at DESC);
CREATE INDEX transaction_lobby_idx ON public.token_transactions(lobby_id);
CREATE TABLE public.match_results(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lobby_id uuid NOT NULL REFERENCES public.lobbies(id), user_id uuid NOT NULL, winner boolean NOT NULL, net_tokens integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(lobby_id,user_id));
GRANT SELECT ON public.match_results TO authenticated; GRANT ALL ON public.match_results TO service_role;
ALTER TABLE public.match_results ENABLE ROW LEVEL SECURITY;
CREATE POLICY result_owner ON public.match_results FOR SELECT TO authenticated USING(user_id=(select auth.uid()));
CREATE INDEX result_user_idx ON public.match_results(user_id,created_at DESC);
CREATE INDEX result_lobby_idx ON public.match_results(lobby_id);
CREATE FUNCTION public.my_lobbies() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT lobby_id FROM public.lobby_members WHERE user_id=auth.uid() $$;
REVOKE ALL ON FUNCTION public.my_lobbies() FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.my_lobbies() TO authenticated,service_role;
CREATE POLICY public_lobbies ON public.lobbies FOR SELECT TO anon USING(NOT private);
CREATE POLICY member_lobbies ON public.lobbies FOR SELECT TO authenticated USING(NOT private OR id IN(select public.my_lobbies()));
CREATE FUNCTION public.create_wallet() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN INSERT INTO public.wallets(user_id) VALUES(NEW.id); INSERT INTO public.token_transactions(user_id,amount,kind) VALUES(NEW.id,1000,'welcome'); RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.create_wallet() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER pife_wallet_signup AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.create_wallet();
INSERT INTO public.wallets(user_id) SELECT id FROM auth.users ON CONFLICT DO NOTHING;
INSERT INTO public.token_transactions(user_id,amount,kind) SELECT user_id,1000,'welcome' FROM public.wallets;
CREATE FUNCTION public.valid_meld(cards integer[]) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public AS $$
WITH c AS(SELECT (v%52)%13+1 AS r,(v%52)/13 AS s FROM unnest(cards) v)
SELECT cardinality(cards)>=3 AND ((SELECT count(DISTINCT r)=1 AND count(DISTINCT s)=count(*) FROM c) OR (SELECT count(DISTINCT s)=1 AND count(DISTINCT r)=count(*) AND max(r)-min(r)+1=count(*) FROM c)) $$;
CREATE FUNCTION public.winning_groups(cards integer[], triples_only boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=public AS $$
DECLARE n integer:=cardinality(cards); mask integer; chosen integer[]; remaining integer[]; rest jsonb; i integer;
BEGIN
IF n=0 THEN RETURN '[]'::jsonb; END IF;
IF n<3 OR n>10 THEN RETURN NULL; END IF;
FOR mask IN 1..((1<<n)-1) LOOP
IF (mask&1)=0 THEN CONTINUE; END IF;
chosen:='{}'; remaining:='{}';
FOR i IN 1..n LOOP IF (mask&(1<<(i-1)))<>0 THEN chosen:=array_append(chosen,cards[i]); ELSE remaining:=array_append(remaining,cards[i]); END IF; END LOOP;
IF (NOT triples_only OR cardinality(chosen)=3) AND public.valid_meld(chosen) THEN
rest:=public.winning_groups(remaining,triples_only);
IF rest IS NOT NULL THEN RETURN jsonb_build_array(to_jsonb(chosen))||rest; END IF;
END IF;
END LOOP;
RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.valid_meld(integer[]) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.valid_meld(integer[]) TO authenticated,service_role;
REVOKE ALL ON FUNCTION public.winning_groups(integer[],boolean) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.winning_groups(integer[],boolean) TO authenticated,service_role;
CREATE FUNCTION public.pife_finish(room uuid, winner uuid, groups jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE l public.lobbies; g public.game_states; p record;
BEGIN SELECT * INTO l FROM public.lobbies WHERE id=room; SELECT * INTO g FROM public.game_states WHERE lobby_id=room;
UPDATE public.lobbies SET status='finished',revision=revision+1 WHERE id=room;
UPDATE public.game_states SET winner_id=winner,revealed=coalesce(groups,'[]'),updated_at=now() WHERE lobby_id=room;
UPDATE public.wallets SET balance=balance+g.pot WHERE user_id=winner;
INSERT INTO public.token_transactions(user_id,lobby_id,amount,kind) VALUES(winner,room,g.pot,'prize');
FOR p IN SELECT * FROM public.lobby_members WHERE lobby_id=room LOOP
INSERT INTO public.match_results(lobby_id,user_id,winner,net_tokens) VALUES(room,p.user_id,p.user_id=winner,CASE WHEN p.user_id=winner THEN g.pot-l.entry ELSE -l.entry END);
END LOOP; END $$;
REVOKE ALL ON FUNCTION public.pife_finish(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.pife_action(action text, room uuid DEFAULT NULL, payload jsonb DEFAULT '{}') RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE uid uuid:=auth.uid(); l public.lobbies; g public.game_states; p public.lobby_members; d integer[]; h integer[]; card integer; cnt integer; next_uid uuid; code text; groups jsonb; x record;
BEGIN
IF uid IS NULL THEN RAISE EXCEPTION 'Entre na sua conta para jogar.'; END IF;
IF action='create' THEN
INSERT INTO public.lobbies(name,host_id,capacity,entry,initial_points,win_cards,private) VALUES(trim(payload->>'name'),uid,(payload->>'capacity')::int,(payload->>'entry')::int,(payload->>'initial_points')::int,(payload->>'win_cards')::int,coalesce((payload->>'private')::boolean,false)) RETURNING * INTO l;
INSERT INTO public.game_states(lobby_id,invite) VALUES(l.id,upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)));
room:=l.id;
action:='join';
ELSIF action='invite' THEN
SELECT lobby_id INTO room FROM public.game_states WHERE invite=upper(trim(payload->>'code'));
IF room IS NULL THEN RAISE EXCEPTION 'Código de convite não encontrado.'; END IF;
action:='join';
END IF;
SELECT * INTO l FROM public.lobbies WHERE id=room FOR UPDATE;
IF l.id IS NULL THEN RAISE EXCEPTION 'Sala não encontrada.'; END IF;
SELECT * INTO g FROM public.game_states WHERE lobby_id=room;
SELECT * INTO p FROM public.lobby_members WHERE lobby_id=room AND user_id=uid;
IF action='join' THEN
IF p.user_id IS NOT NULL AND NOT p.abandoned THEN RETURN room; END IF;
IF l.private AND l.host_id<>uid AND coalesce(upper(trim(payload->>'code')),'')<>g.invite THEN RAISE EXCEPTION 'Esta sala exige um código de convite.'; END IF;
IF l.status<>'waiting' OR l.player_count>=l.capacity THEN RAISE EXCEPTION 'A sala está cheia ou já começou.'; END IF;
IF (SELECT balance FROM public.wallets WHERE user_id=uid)<l.entry THEN RAISE EXCEPTION 'Tokens insuficientes para esta sala.'; END IF;
SELECT min(s) INTO cnt FROM generate_series(0,l.capacity-1) s WHERE NOT EXISTS(SELECT 1 FROM public.lobby_members WHERE lobby_id=room AND seat=s);
INSERT INTO public.lobby_members(lobby_id,user_id,seat,points) VALUES(room,uid,cnt,l.initial_points);
UPDATE public.lobbies SET player_count=player_count+1,host_id=coalesce(host_id,uid),revision=revision+1 WHERE id=room;
RETURN room;
END IF;
IF p.user_id IS NULL OR p.abandoned THEN RAISE EXCEPTION 'Você não participa desta sala.'; END IF;
IF action='start' THEN
IF l.host_id<>uid OR l.status<>'waiting' THEN RAISE EXCEPTION 'Somente o anfitrião pode iniciar.'; END IF;
IF l.player_count<>l.capacity THEN RAISE EXCEPTION 'Aguarde todos os jogadores.'; END IF;
FOR x IN SELECT user_id FROM public.lobby_members WHERE lobby_id=room ORDER BY user_id LOOP
PERFORM 1 FROM public.wallets WHERE user_id=x.user_id FOR UPDATE;
IF (SELECT balance FROM public.wallets WHERE user_id=x.user_id)<l.entry THEN RAISE EXCEPTION 'Um jogador não tem tokens suficientes.'; END IF;
UPDATE public.wallets SET balance=balance-l.entry WHERE user_id=x.user_id;
INSERT INTO public.token_transactions(user_id,lobby_id,amount,kind) VALUES(x.user_id,room,-l.entry,'entry');
END LOOP;
SELECT array_agg(v ORDER BY random()) INTO d FROM generate_series(0,103) v;
FOR x IN SELECT user_id FROM public.lobby_members WHERE lobby_id=room ORDER BY seat LOOP
UPDATE public.lobby_members SET hand=d[1:9] WHERE lobby_id=room AND user_id=x.user_id; d:=d[10:cardinality(d)];
END LOOP;
SELECT user_id INTO next_uid FROM public.lobby_members WHERE lobby_id=room ORDER BY random() LIMIT 1;
UPDATE public.game_states SET deck=d[2:cardinality(d)],discard=ARRAY[d[1]],turn_id=next_uid,phase='draw',pot=l.entry*l.player_count,updated_at=now() WHERE lobby_id=room;
UPDATE public.lobbies SET status='playing',revision=revision+1 WHERE id=room;
RETURN room;
END IF;
IF action='leave' THEN
IF l.status='waiting' THEN
DELETE FROM public.lobby_members WHERE lobby_id=room AND user_id=uid;
SELECT user_id INTO next_uid FROM public.lobby_members WHERE lobby_id=room ORDER BY seat LIMIT 1;
UPDATE public.lobbies SET player_count=player_count-1,host_id=CASE WHEN host_id=uid THEN next_uid ELSE host_id END,revision=revision+1 WHERE id=room;
ELSIF l.status='playing' THEN
UPDATE public.lobby_members SET abandoned=true WHERE lobby_id=room AND user_id=uid;
SELECT count(*) INTO cnt FROM public.lobby_members WHERE lobby_id=room AND NOT abandoned;
IF cnt=1 THEN SELECT user_id INTO next_uid FROM public.lobby_members WHERE lobby_id=room AND NOT abandoned; PERFORM public.pife_finish(room,next_uid,'[]');
ELSE
IF g.turn_id=uid THEN SELECT user_id INTO next_uid FROM public.lobby_members WHERE lobby_id=room AND NOT abandoned ORDER BY (seat-p.seat+l.capacity)%l.capacity LIMIT 1; UPDATE public.game_states SET turn_id=next_uid,phase='draw',updated_at=now() WHERE lobby_id=room; END IF;
UPDATE public.lobbies SET revision=revision+1 WHERE id=room;
END IF;
END IF; RETURN room;
END IF;
IF l.status<>'playing' THEN RAISE EXCEPTION 'A partida não está em andamento.'; END IF;
IF action='timeout' THEN
IF g.updated_at>now()-interval '120 seconds' THEN RAISE EXCEPTION 'O jogador ainda tem tempo para jogar.'; END IF;
SELECT * INTO x FROM public.lobby_members WHERE lobby_id=room AND user_id=g.turn_id;
IF g.phase='discard' THEN card:=x.hand[cardinality(x.hand)]; UPDATE public.lobby_members SET hand=array_remove(hand,card) WHERE lobby_id=room AND user_id=g.turn_id; UPDATE public.game_states SET discard=array_append(discard,card) WHERE lobby_id=room; END IF;
SELECT user_id INTO next_uid FROM public.lobby_members WHERE lobby_id=room AND NOT abandoned AND user_id<>g.turn_id ORDER BY (seat-x.seat+l.capacity)%l.capacity LIMIT 1;
UPDATE public.game_states SET turn_id=next_uid,phase='draw',updated_at=now() WHERE lobby_id=room;
UPDATE public.lobbies SET revision=revision+1 WHERE id=room; RETURN room;
END IF;
IF g.turn_id<>uid THEN RAISE EXCEPTION 'Aguarde a sua vez.'; END IF;
IF action IN('draw','pickup') THEN
IF g.phase<>'draw' THEN RAISE EXCEPTION 'Você já comprou uma carta.'; END IF;
IF action='pickup' THEN
IF cardinality(g.discard)=0 THEN RAISE EXCEPTION 'A lixeira está vazia.'; END IF;
card:=g.discard[cardinality(g.discard)]; UPDATE public.game_states SET discard=discard[1:cardinality(discard)-1] WHERE lobby_id=room;
ELSE
IF cardinality(g.deck)=0 THEN
IF cardinality(g.discard)<2 THEN RAISE EXCEPTION 'Não há cartas para comprar. Pegue a lixeira.'; END IF;
SELECT array_agg(v ORDER BY random()) INTO d FROM unnest(g.discard[1:cardinality(g.discard)-1]) v;
g.deck:=d; UPDATE public.game_states SET discard=ARRAY[g.discard[cardinality(g.discard)]] WHERE lobby_id=room;
END IF;
card:=g.deck[1]; UPDATE public.game_states SET deck=g.deck[2:cardinality(g.deck)] WHERE lobby_id=room;
END IF;
UPDATE public.lobby_members SET hand=array_append(hand,card) WHERE lobby_id=room AND user_id=uid;
UPDATE public.game_states SET phase='discard',updated_at=now() WHERE lobby_id=room;
ELSIF action IN('discard','win') THEN
IF g.phase<>'discard' THEN RAISE EXCEPTION 'Compre uma carta primeiro.'; END IF;
card:=(payload->>'card')::int; h:=p.hand;
IF action='discard' OR l.win_cards=9 THEN
IF card IS NULL OR NOT card=ANY(h) THEN RAISE EXCEPTION 'Selecione uma carta da sua mão.'; END IF;
h:=array_remove(h,card);
END IF;
IF action='win' THEN
IF cardinality(h)<>l.win_cards THEN RAISE EXCEPTION 'Quantidade incorreta de cartas.'; END IF;
groups:=public.winning_groups(h,l.win_cards=9);
IF groups IS NULL THEN RAISE EXCEPTION 'Suas cartas ainda não formam jogos válidos.'; END IF;
UPDATE public.lobby_members SET hand=h WHERE lobby_id=room AND user_id=uid;
PERFORM public.pife_finish(room,uid,groups); RETURN room;
END IF;
UPDATE public.lobby_members SET hand=h WHERE lobby_id=room AND user_id=uid;
SELECT user_id INTO next_uid FROM public.lobby_members WHERE lobby_id=room AND NOT abandoned AND user_id<>uid ORDER BY (seat-p.seat+l.capacity)%l.capacity LIMIT 1;
UPDATE public.game_states SET discard=array_append(discard,card),phase='draw',turn_id=next_uid,updated_at=now() WHERE lobby_id=room;
ELSE RAISE EXCEPTION 'Ação inválida.';
END IF;
UPDATE public.lobbies SET revision=revision+1 WHERE id=room;
RETURN room;
END $$;
REVOKE ALL ON FUNCTION public.pife_action(text,uuid,jsonb) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.pife_action(text,uuid,jsonb) TO authenticated,service_role;
CREATE FUNCTION public.pife_room(room uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE l public.lobbies; g public.game_states; uid uuid:=auth.uid();
BEGIN
IF uid IS NULL OR NOT EXISTS(SELECT 1 FROM public.lobby_members WHERE lobby_id=room AND user_id=uid) THEN RAISE EXCEPTION 'Entre na sala para visualizar a partida.'; END IF;
SELECT * INTO l FROM public.lobbies WHERE id=room;
SELECT * INTO g FROM public.game_states WHERE lobby_id=room;
RETURN jsonb_build_object('lobby',to_jsonb(l),'invite',CASE WHEN l.host_id=uid AND l.private THEN g.invite ELSE NULL END,'deck_count',cardinality(g.deck),'top_discard',g.discard[cardinality(g.discard)],'turn_id',g.turn_id,'phase',g.phase,'pot',g.pot,'winner_id',g.winner_id,'revealed',g.revealed,'updated_at',g.updated_at,'players',(SELECT jsonb_agg(jsonb_build_object('user_id',user_id,'seat',seat,'points',points,'abandoned',abandoned,'card_count',cardinality(hand),'hand',CASE WHEN user_id=uid OR l.status='finished' THEN to_jsonb(hand) ELSE '[]'::jsonb END) ORDER BY seat) FROM public.lobby_members WHERE lobby_id=room));
END $$;
REVOKE ALL ON FUNCTION public.pife_room(uuid) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.pife_room(uuid) TO authenticated,service_role;
CREATE FUNCTION public.pife_ranking() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM (SELECT 'Jogador '||upper(substr(user_id::text,1,4)) AS name,count(*) FILTER(WHERE winner)::integer AS wins,count(*)::integer AS games FROM public.match_results GROUP BY user_id ORDER BY count(*) FILTER(WHERE winner) DESC LIMIT 20) r $$;
REVOKE ALL ON FUNCTION public.pife_ranking() FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.pife_ranking() TO anon,authenticated,service_role;
ALTER PUBLICATION supabase_realtime ADD TABLE public.lobbies;
INSERT INTO public.lobbies(name,capacity,entry,initial_points,win_cards) VALUES('Mesa dos amigos',4,100,100,9),('Pife sem pressa',2,0,100,9),('Clube dos nove',3,50,100,9),('Tudo ou nada',4,250,100,10),('Primeira rodada',4,0,100,9),('Duelo de ases',2,100,100,10);
INSERT INTO public.game_states(lobby_id,invite) SELECT id,upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)) FROM public.lobbies;