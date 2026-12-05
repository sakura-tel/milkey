import { createSystemUser } from './create-system-user';
import { renderFollowRelay } from '../remote/activitypub/renderer/follow-relay';
import { renderActivity, attachLdSignature } from '../remote/activitypub/renderer';
import renderUndo from '../remote/activitypub/renderer/undo';
import { deliver } from '../queue';
import { ILocalUser } from '../models/entities/user';
import { Users, Relays } from '../models';
import { genId } from '../misc/gen-id';

const ACTOR_USERNAME = 'relay.actor' as const;

export async function getRelayActor(): Promise<ILocalUser> {
	const user = await Users.findOne({
		host: null,
		username: ACTOR_USERNAME
	});

	if (user) return user as ILocalUser;

	const created = await createSystemUser(ACTOR_USERNAME);
	return created as ILocalUser;
}

export async function addRelay(inbox: string) {
	const relay = await Relays.save({
		id: genId(),
		inbox,
		status: 'requesting'
	});

	const relayActor = await getRelayActor();
	const follow = await renderFollowRelay(relay, relayActor);
	const activity = renderActivity(follow);
	deliver(relayActor, activity, relay.inbox);

	return relay;
}

export async function removeRelay(inbox: string) {
	const relay = await Relays.findOne({
		inbox
	});

	if (relay == null) {
		throw 'relay not found';
	}

	const relayActor = await getRelayActor();
	const follow = renderFollowRelay(relay, relayActor);
	const undo = renderUndo(follow, relayActor);
	const activity = renderActivity(undo);
	deliver(relayActor, activity, relay.inbox);

	await Relays.delete(relay.id);
}

export async function listRelay() {
	const relays = await Relays.find();
	return relays;
}

export async function relayAccepted(id: string, actor: { inbox: string | null; sharedInbox: string | null; }): Promise<string> {
	return JSON.stringify(await updateRequestingRelayStatus(id, actor, 'accepted'));
}

export async function relayRejected(id: string, actor: { inbox: string | null; sharedInbox: string | null; }): Promise<string> {
	return JSON.stringify(await updateRequestingRelayStatus(id, actor, 'rejected'));
}

async function updateRequestingRelayStatus(id: string, actor: { inbox: string | null; sharedInbox: string | null; }, status: 'accepted' | 'rejected') {
	const relay = await Relays.findOne({ id });
	if (relay == null) return { affected: 0 };
	// 応答してきたのがリレー自身でなければ受け付けない
	if (actor.inbox !== relay.inbox && actor.sharedInbox !== relay.inbox) return { affected: 0 };

	const result = await Relays.update({ id, status: 'requesting' }, { status });
	return { affected: result.affected ?? 0 };
}

export async function isRelayActor(actor: { inbox: string | null; sharedInbox: string | null }): Promise<boolean> {
	const relays = await Relays.find({
		status: 'accepted',
	});
	return relays.some(relay =>
		(actor.inbox != null && relay.inbox === actor.inbox)
		|| (actor.sharedInbox != null && relay.inbox === actor.sharedInbox),
	);
}

export async function deliverToRelays(user: ILocalUser, activity: any) {
	if (activity == null) return;

	const relays = await Relays.find({
		status: 'accepted'
	});
	if (relays.length === 0) return;

	const copy = JSON.parse(JSON.stringify(activity));
	if (!copy.to) copy.to = ['https://www.w3.org/ns/activitystreams#Public'];

	const signed = await attachLdSignature(copy, user);

	for (const relay of relays) {
		deliver(user, signed, relay.inbox);
	}
}
