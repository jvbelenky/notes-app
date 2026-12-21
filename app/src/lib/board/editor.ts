// The only module that loads tldraw and React: a board note's editor, behind one dynamic import.
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
	AssetRecordType,
	createShapeId,
	getSnapshot,
	loadSnapshot,
	Tldraw,
	type Editor,
	type TLAssetStore,
	type TLComponents,
	type TLRichText,
	type TLStoreSnapshot,
	type TLUiOverrides
} from 'tldraw';
import { getAssetUrlsByImport } from '@tldraw/assets/imports.vite';
import 'tldraw/tldraw.css';
import { forBoardText, parseBoard } from '../model/board';
import { addImage, imageUrl } from '../images/store';

export type { Editor };

export type BoardOpts = {
	content: string;
	licenseKey: string | undefined;
	colorScheme: 'light' | 'dark' | 'system';
	onChange: (content: string) => void;
	/** Ctrl+Z with nothing left to undo on the board; true when something outside it was undone. */
	undoPast: () => boolean;
	/** Content from elsewhere could not be shown: the board should give way to its read-only view. */
	onError: (e: unknown) => void;
};

export type BoardMount = {
	editor: Editor;
	setContent(content: string): void;
	flush(): void;
	exportPng(): Promise<Blob | null>;
	/** Whether the last Escape went to tldraw (something was selected or being edited). */
	escapes(): boolean;
	focus(): void;
	destroy(): void;
};

const SAVE_MS = 500;

const assetUrls = getAssetUrlsByImport();

// Images live in the app's image store. tldraw only takes some URL schemes for an asset's src,
// so a board's doc holds image `<id>` as `asset:img:<id>` (model/board reads it as `img:<id>`).
const IMG = 'asset:img:';
const assets: TLAssetStore = {
	upload: async (_asset, file) => ({ src: IMG + (await addImage(file)) }),
	resolve: (asset) => {
		const src = asset.props.src;
		if (typeof src === 'string' && src.startsWith(IMG)) return imageUrl(src.slice(IMG.length));
		return src;
	}
};

const components: TLComponents = {
	MainMenu: null,
	PageMenu: null,
	HelpMenu: null,
	DebugMenu: null,
	DebugPanel: null,
	MenuPanel: null,
	SharePanel: null
};

/** Builds the content into the editor's empty document, as a remote change outside the undo history. */
function load(editor: Editor, blank: TLStoreSnapshot, content: string): void {
	const board = parseBoard(content);
	if (board.form === 'bad') throw new Error('unreadable board');
	const doc = board.form === 'doc' ? (JSON.parse(content) as { doc: TLStoreSnapshot }).doc : blank;
	editor.run(
		() =>
			editor.store.mergeRemoteChanges(() => {
				loadSnapshot(editor.store, { document: doc });
				if (board.form !== 'seed') return;
				for (const it of board.items) {
					if (it.kind === 'text' && it.doc) {
						editor.createShape({
							id: createShapeId(),
							type: 'text',
							x: it.x,
							y: it.y,
							props: {
								richText: forBoardText(it.doc) as TLRichText,
								autoSize: false,
								w: it.w
							}
						});
					} else if (it.kind === 'image' && it.src) {
						const assetId = AssetRecordType.createId();
						editor.createAssets([
							AssetRecordType.create({
								id: assetId,
								type: 'image',
								props: {
									name: 'image',
									src: it.src.startsWith('img:') ? `asset:${it.src}` : it.src,
									w: it.w,
									h: it.h,
									mimeType: null,
									isAnimated: false
								}
							})
						]);
						editor.createShape({
							id: createShapeId(),
							type: 'image',
							x: it.x,
							y: it.y,
							props: { assetId, w: it.w, h: it.h }
						});
					}
				}
			}),
		{ history: 'ignore' }
	);
	editor.clearHistory();
	const bounds = editor.getCurrentPageBounds();
	if (bounds) editor.zoomToBounds(bounds, { targetZoom: 1, immediate: true });
}

/** Mounts tldraw into `el` with the board's content; rejects when the content can't be loaded. */
export function mountBoard(el: HTMLElement, opts: BoardOpts): Promise<BoardMount> {
	const root = createRoot(el);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let pending = false;
	let escaped = false;
	let gone = false;
	let ed: Editor | null = null;

	// the store tells its listeners about changes on the next frame; listen() tells them now
	const deliver = () => ed?.store.listen(() => {})();
	const save = () => {
		deliver();
		clearTimeout(timer);
		if (!pending || !ed) return;
		pending = false;
		opts.onChange(JSON.stringify({ board: 1, doc: getSnapshot(ed.store).document }));
	};
	const onEscape = (e: KeyboardEvent) => {
		if (e.key !== 'Escape' || !ed) return;
		escaped = ed.getSelectedShapeIds().length > 0 || ed.getEditingShapeId() !== null;
	};
	el.addEventListener('keydown', onEscape, true);
	const unmount = () => {
		if (gone) return;
		gone = true;
		clearTimeout(timer);
		el.removeEventListener('keydown', onEscape, true);
		root.unmount();
	};

	const overrides: TLUiOverrides = {
		actions: (editor, actions) => {
			const undo = actions.undo;
			return {
				...actions,
				// Ctrl+D keeps its app-wide meaning
				duplicate: { ...actions.duplicate, kbd: undefined },
				undo: {
					...undo,
					onSelect: (source) => {
						if (!editor.getCanUndo() && opts.undoPast()) return;
						return undo.onSelect(source);
					}
				}
			};
		}
	};

	return new Promise<BoardMount>((resolve, reject) => {
		const onMount = (editor: Editor) => {
			ed = editor;
			// tldraw keeps its own colour scheme preference, which would win over the prop
			editor.user.updateUserPreferences({ colorScheme: opts.colorScheme });
			const blank = editor.store.getStoreSnapshot('document');
			try {
				load(editor, blank, opts.content);
			} catch (e) {
				queueMicrotask(unmount);
				reject(e);
				return;
			}
			const stop = editor.store.listen(
				() => {
					pending = true;
					clearTimeout(timer);
					timer = setTimeout(save, SAVE_MS);
				},
				{ source: 'user', scope: 'document' }
			);
			resolve({
				editor,
				setContent: (content) => {
					// what arrived wins over a change not yet saved
					deliver();
					pending = false;
					clearTimeout(timer);
					try {
						load(editor, blank, content);
					} catch (e) {
						opts.onError(e);
					}
				},
				flush: save,
				exportPng: async () => {
					const ids = [...editor.getCurrentPageShapeIds()];
					if (!ids.length) return null;
					const { blob } = await editor.toImage(ids, {
						format: 'png',
						background: true,
						padding: 32,
						pixelRatio: 2
					});
					return blob;
				},
				escapes: () => escaped,
				focus: () => editor.focus(),
				destroy: () => {
					save();
					stop();
					unmount();
				}
			});
		};
		root.render(
			createElement(Tldraw, {
				licenseKey: opts.licenseKey,
				colorScheme: opts.colorScheme,
				assetUrls,
				assets,
				components,
				overrides,
				onMount
			})
		);
	});
}
