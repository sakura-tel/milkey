import autobind from 'autobind-decorator';
import { isMutedUserRelated } from '../../../../misc/is-muted-user-related';
import Channel from '../channel';
import { Notes } from '../../../../models';
import { PackedNote } from '../../../../models/repositories/note';
import { normalizeForSearch } from '../../../../misc/normalize-for-search';

// タグのグループの最大数
const MAX_TAG_GROUPS = 32;
// 1つのタググループ内の最大タグ数
const MAX_TAGS_PER_GROUP = 32;
// タグの最大文字数
const MAX_TAG_LENGTH = 128;

export default class extends Channel {
	public readonly chName = 'hashtag';
	public static shouldShare = false;
	public static requireCredential = false;
	private q: string[][];

	@autobind
	public async init(params: any) {
		if (!Array.isArray(params.q)) return false;
		if (params.q.length < 1 || params.q.length > MAX_TAG_GROUPS) return false;
		if (!params.q.every((x): x is string[] => (
			Array.isArray(x) &&
			x.length >= 1 &&
			x.length <= MAX_TAGS_PER_GROUP &&
			x.every(y => typeof y === 'string' && y.length >= 1 && Array.from(y).length <= MAX_TAG_LENGTH)
		))) return false;

		this.q = params.q.map(tags => tags.map(tag => normalizeForSearch(tag)));

		if (this.q == null) return;

		// Subscribe stream
		this.subscriber.on('notesStream', this.onNote);
	}

	@autobind
	private async onNote(note: PackedNote) {
		if (note.isHidden) return;
		const noteTags = note.tags ? note.tags.map((t: string) => t.toLowerCase()) : [];
		const matched = this.q.some(tags => tags.every(tag => noteTags.includes(tag)));
		if (!matched) return;

		// Renoteなら再pack
		if (note.renoteId != null) {
			note.renote = await Notes.pack(note.renoteId, this.user, {
				detail: true
			});
		}

		// 流れてきたNoteがミュートしているユーザーが関わるものだったら無視する
		if (isMutedUserRelated(note, this.muting, false)) return;
		if (isMutedUserRelated(note, this.renoteMuting, true)) return;

		this.send('note', note);
	}

	@autobind
	public dispose() {
		// Unsubscribe events
		this.subscriber.off('notesStream', this.onNote);
	}
}
