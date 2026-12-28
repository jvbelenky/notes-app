import { describe, expect, it } from 'vitest';
import { newNote } from '../model/edits';
import type { Note } from '../model/types';
import { actsFor } from './bubbleActs';

const NOW = 1_000_000_000;
const make = (over: Partial<Note>): Note => ({ ...newNote('n', NOW - 5000), ...over });
const keys = (ns: Note[]) => actsFor(ns, NOW).map((a) => a.key);

describe('actsFor', () => {
	it('a live note gets Pin, Archive and Trash, in that order', () => {
		expect(keys([make({ triage: 'new' })])).toEqual(['pin', 'archive', 'trash']);
	});
	it('a pinned note gets Unpin; a group pins unless all are pinned', () => {
		expect(keys([make({ triage: 'new', pinned: true })])).toEqual(['unpin', 'archive', 'trash']);
		expect(keys([make({ triage: 'new', pinned: true }), make({ triage: 'new' })])).toEqual([
			'pin',
			'archive',
			'trash'
		]);
	});
	it('Unsnooze comes first, only while a note is snoozed', () => {
		expect(keys([make({ triage: 'on', triageDue: NOW + 1000 })])).toEqual([
			'unsnooze',
			'pin',
			'archive',
			'trash'
		]);
		expect(keys([make({ triage: 'on', triageDue: NOW - 1000 })])).toEqual([
			'pin',
			'archive',
			'trash'
		]);
	});
	it('a group shows Unsnooze when any of it is snoozed', () => {
		expect(keys([make({ triage: 'new' }), make({ triage: 'on', triageDue: NOW + 1 })])).toEqual([
			'unsnooze',
			'pin',
			'archive',
			'trash'
		]);
	});
	it('an archived note has nowhere to archive to', () => {
		expect(keys([make({ archived: true })])).toEqual(['trash']);
	});
});
