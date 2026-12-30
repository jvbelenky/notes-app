// The only module that loads tldraw and React: a board note's editor, behind one dynamic import.
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
	AssetRecordType,
	createShapeId,
	getSnapshot,
	loadSnapshot,
	Tldraw,
	toRichText,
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
import { IMG, imageId, REMOTE_SHAPES, safeAsset, safeStore } from './safe';
import { Scissors } from './split';
import { addImage, imageUrl } from '../images/store';

export type { Editor };

export type BoardOpts = {
	content: string;
	/** Empty when there is none: undefined would have tldraw look for one in the environment. */
	licenseKey: string;
	colorScheme: 'light' | 'dark' | 'system';
	onChange: (content: string) => void;
	/** Ctrl+Z with nothing left to undo on the board; true when something outside it was undone. */
	undoPast: () => boolean;
	/** Content from elsewhere could not be shown: the board should give way to its read-only view. */
	onError: (e: unknown) => void;
	/** Aborting before the board is ready takes the half-made board away. */
	signal?: AbortSignal;
};

export type BoardMount = {
	editor: Editor;
	setContent(content: string): void;
	flush(): void;
	/**
	 * The page as a PNG; null when empty, rejects when the render fails. With `maxSide`, its
	 * long side is at most that many pixels.
	 */
	exportPng(maxSide?: number): Promise<Blob | null>;
	/** Whether the last Escape went to tldraw (something was selected or being edited). */
	escapes(): boolean;
	focus(): void;
	destroy(): void;
};

const SAVE_MS = 500;

const assetUrls = getAssetUrlsByImport();

// Images live in the app's image store, and only those are ever shown: nothing on a board
// loads from outside the app. tldraw only takes some URL schemes for an asset's src, so a board's
// doc holds image `<id>` as `asset:img:<id>` (model/board reads it as `img:<id>`).
const assets: TLAssetStore = {
	upload: async (_asset, file) => ({ src: IMG + (await addImage(file)) }),
	resolve: (asset) => {
		const id = imageId(asset.props.src);
		return id ? imageUrl(id) : null;
	}
};

const keyboardAndMouse = () =>
	typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;

const components: TLComponents = {
	MainMenu: null,
	PageMenu: null,
	HelpMenu: null,
	DebugMenu: null,
	DebugPanel: null,
	SharePanel: null,
	InFrontOfTheCanvas: Scissors
};

/**
 * Builds the content into the editor's empty document, as a remote change outside the undo
 * history; `fit` zooms to it (at most 100%), which only a board just opened does.
 */
function load(editor: Editor, blank: TLStoreSnapshot, content: string, fit: boolean): void {
	const board = parseBoard(content);
	if (board.form === 'bad') throw new Error('unreadable board');
	let doc = blank;
	if (board.form === 'doc') {
		const stored = (JSON.parse(content) as { doc: TLStoreSnapshot }).doc;
		// what loads from elsewhere is left out of what is shown, not of what is stored
		doc = { ...stored, store: safeStore(stored.store) as TLStoreSnapshot['store'] };
	}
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
					} else if (it.kind === 'image' && it.src?.startsWith('img:')) {
						const assetId = AssetRecordType.createId();
						editor.createAssets([
							AssetRecordType.create({
								id: assetId,
								type: 'image',
								props: {
									name: 'image',
									src: `asset:${it.src}`,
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
	const bounds = fit ? editor.getCurrentPageBounds() : undefined;
	if (bounds) editor.zoomToBounds(bounds, { targetZoom: 1, immediate: true });
}

/**
 * Every shape on the page as a PNG at twice its size, or smaller so its long side is at most
 * `maxSide`; null when the page is empty.
 */
export async function pagePng(editor: Editor, maxSide = Infinity): Promise<Blob | null> {
	const ids = [...editor.getCurrentPageShapeIds()];
	if (!ids.length) return null;
	const png = (pixelRatio: number) =>
		editor.toImage(ids, { format: 'png', background: true, padding: 32, pixelRatio });
	const bounds = editor.getCurrentPageBounds();
	const long = bounds ? Math.max(bounds.w, bounds.h) + 64 : 0;
	let ratio = long > 0 ? Math.min(2, maxSide / long) : 2;
	let out = await png(ratio);
	// what a shape draws past its bounds (strokes, labels) makes the picture larger than guessed;
	// the size given back is in page units, the picture's pixels are that times the ratio
	const got = Math.max(out.width, out.height) * ratio;
	if (got > maxSide) {
		ratio *= maxSide / got;
		out = await png(ratio);
	}
	return out.blob;
}

/** What would reach outside the app becomes what can't: links are text, embeds never stay. */
function keepLocal(editor: Editor): () => void {
	const asText = (text: string, point?: { x: number; y: number }) => {
		const at = point ?? editor.getViewportPageBounds().center;
		editor.createShape({
			id: createShapeId(),
			type: 'text',
			x: at.x,
			y: at.y,
			props: { richText: toRichText(text) }
		});
	};
	editor.registerExternalContentHandler('url', ({ url, point }) => asText(url, point));
	editor.registerExternalContentHandler('embed', ({ url, point }) => asText(url, point));
	editor.registerExternalContentHandler('svg-text', ({ text, point }) =>
		editor.putExternalContent({
			type: 'files',
			files: [new File([text], 'image.svg', { type: 'image/svg+xml' })],
			point
		})
	);
	editor.registerExternalAssetHandler('url', null);
	const offs = [
		editor.sideEffects.registerBeforeCreateHandler('asset', (a) => safeAsset(a)),
		editor.sideEffects.registerBeforeChangeHandler('asset', (_prev, next) => safeAsset(next)),
		editor.sideEffects.registerAfterCreateHandler('shape', (s) => {
			if (REMOTE_SHAPES.has(s.type)) editor.deleteShape(s.id);
		})
	];
	return () => offs.forEach((off) => off());
}

/** Mounts tldraw into `el` with the board's content; rejects when the content can't be loaded. */
export function mountBoard(el: HTMLElement, opts: BoardOpts): Promise<BoardMount> {
	if (opts.signal?.aborted) return Promise.reject(opts.signal.reason);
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
		const doc = getSnapshot(ed.store).document;
		// each device's `user` record stays on that device
		const store = Object.fromEntries(
			Object.entries(doc.store).filter(([, r]) => r.typeName !== 'user')
		) as typeof doc.store;
		opts.onChange(JSON.stringify({ board: 1, doc: { ...doc, store } }));
	};
	const onEscape = (e: KeyboardEvent) => {
		if (e.key !== 'Escape' || !ed) return;
		escaped = ed.getSelectedShapeIds().length > 0 || ed.getEditingShapeId() !== null;
		// only for this keypress: the app's handlers run in the same dispatch, before the timeout
		setTimeout(() => (escaped = false), 0);
	};
	el.addEventListener('keydown', onEscape, true);
	// tldraw takes keys (on the body) while it counts itself focused: only while the person is
	// on the board, so keys pressed elsewhere in the app are never also the board's
	const onPointerDown = (e: PointerEvent) => {
		if (!ed) return;
		if (e.composedPath().includes(el)) ed.focus();
		else ed.blur({ blurContainer: false });
	};
	const onFocusOut = (e: FocusEvent) => {
		const to = e.relatedTarget;
		if (ed && to instanceof Node && !el.contains(to)) ed.blur({ blurContainer: false });
	};
	document.addEventListener('pointerdown', onPointerDown, true);
	el.addEventListener('focusout', onFocusOut);
	let local = () => {};
	const unmount = () => {
		if (gone) return;
		gone = true;
		clearTimeout(timer);
		el.removeEventListener('keydown', onEscape, true);
		document.removeEventListener('pointerdown', onPointerDown, true);
		el.removeEventListener('focusout', onFocusOut);
		local();
		root.unmount();
	};

	const overrides: TLUiOverrides = {
		actions: (editor, actions) => {
			const undo = actions.undo;
			const kept = { ...actions };
			// embeds show another site
			for (const id of [
				'insert-embed',
				'convert-to-embed',
				'convert-to-bookmark',
				'open-embed-link'
			])
				delete kept[id];
			return {
				...kept,
				// Ctrl+D keeps its app-wide meaning
				duplicate: { ...actions.duplicate, kbd: undefined },
				// Ctrl+Y redoes as it does everywhere else in the app
				redo: { ...actions.redo, kbd: 'cmd+shift+z,ctrl+shift+z,cmd+y,ctrl+y' },
				undo: {
					...undo,
					// with nothing to undo on the board tldraw would not run the action at all, and
					// Ctrl+Z could never reach the conversion's Undo
					isEnabled: () => true,
					onSelect: (source) => {
						if (!editor.getCanUndo() && opts.undoPast()) return;
						return undo.onSelect(source);
					}
				}
			};
		},
		tools: (_editor, tools) => {
			const kept = { ...tools };
			delete kept.embed;
			return kept;
		}
	};

	return new Promise<BoardMount>((resolve, reject) => {
		let ready = false;
		opts.signal?.addEventListener('abort', () => {
			if (ready) return;
			unmount();
			reject(opts.signal!.reason);
		});
		const onMount = (editor: Editor) => {
			if (gone) return;
			ed = editor;
			local = keepLocal(editor);
			// tldraw keeps its own colour scheme preference, which would win over the prop
			editor.user.updateUserPreferences({ colorScheme: opts.colorScheme });
			const blank = editor.store.getStoreSnapshot('document');
			try {
				load(editor, blank, opts.content, true);
			} catch (e) {
				queueMicrotask(unmount);
				reject(e);
				return;
			}
			const stop = editor.store.listen(
				({ changes }) => {
					// tldraw adds this device's own `user` record to a doc it opens: not an edit
					const records = [
						...Object.values(changes.added),
						...Object.values(changes.updated).map(([, to]) => to),
						...Object.values(changes.removed)
					];
					if (records.every((r) => r.typeName === 'user')) return;
					pending = true;
					clearTimeout(timer);
					timer = setTimeout(save, SAVE_MS);
				},
				{ source: 'user', scope: 'document' }
			);
			ready = true;
			resolve({
				editor,
				setContent: (content) => {
					// what arrived wins over a change not yet saved
					deliver();
					pending = false;
					clearTimeout(timer);
					try {
						// the camera stays where the person left it
						load(editor, blank, content, false);
					} catch (e) {
						opts.onError(e);
					}
				},
				flush: save,
				exportPng: (maxSide) => pagePng(editor, maxSide),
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
				// focused only when the person is on it (see onPointerDown, and BoardMount.focus):
				// tldraw focused with the page's focus elsewhere would take that key too
				autoFocus: false,
				assetUrls,
				assets,
				// with a keyboard and mouse, no undo/redo/delete bar: the shortcuts do all of it
				components: keyboardAndMouse() ? { ...components, MenuPanel: null } : components,
				options: keyboardAndMouse() ? { actionShortcutsLocation: 'menu' } : undefined,
				overrides,
				onMount
			})
		);
	});
}
