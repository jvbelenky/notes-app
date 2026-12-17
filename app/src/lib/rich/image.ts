// An image in a note: `img:<id>`, shown from this device's store, or a grey box until it is here.
import Image from '@tiptap/extension-image';
import type { Node as PMNode } from '@tiptap/pm/model';
import { imageUrl, onImageArrived } from '../images/store';

const idOf = (src: unknown): string | null =>
	typeof src === 'string' && src.startsWith('img:') ? src.slice(4) : null;

export type ImageTextAction = 'copy' | 'insert';
type OnText = (id: string, action: ImageTextAction) => void;

function button(text: string): HTMLButtonElement {
	const b = document.createElement('button');
	b.type = 'button';
	b.textContent = text;
	return b;
}

/**
 * The image's Text button (shown on hover, or on the phone once the image is tapped) and what
 * it offers. `close` shuts the offer and stops listening.
 */
function textActions(id: string, onText: OnText): { el: HTMLElement; close: () => void } {
	const el = document.createElement('div');
	el.setAttribute('data-image-text', '');
	el.contentEditable = 'false';
	const toggle = button('Text');
	toggle.setAttribute('aria-label', 'Text from image');
	toggle.setAttribute('aria-expanded', 'false');
	const offer = document.createElement('div');
	offer.hidden = true;
	const outside = (e: Event) => {
		if (!el.contains(e.target as Node)) close();
	};
	const close = () => {
		offer.hidden = true;
		toggle.setAttribute('aria-expanded', 'false');
		el.removeAttribute('data-open');
		document.removeEventListener('pointerdown', outside, true);
	};
	const open = () => {
		offer.hidden = false;
		toggle.setAttribute('aria-expanded', 'true');
		el.setAttribute('data-open', '');
		document.addEventListener('pointerdown', outside, true);
	};
	const item = (text: string, action: ImageTextAction) => {
		const b = button(text);
		b.addEventListener('click', () => {
			close();
			onText(id, action);
		});
		return b;
	};
	offer.append(item('Copy text', 'copy'), item('Insert below', 'insert'));
	toggle.addEventListener('click', () => (offer.hidden ? open() : close()));
	// the editor keeps its selection and focus
	el.addEventListener('mousedown', (e) => e.preventDefault());
	el.addEventListener('keydown', (e) => {
		if (e.key !== 'Escape' || offer.hidden) return;
		e.preventDefault();
		close();
		toggle.focus();
	});
	el.append(toggle, offer);
	return { el, close };
}

export const NoteImage = Image.extend<{ onText: OnText }>({
	// only this app's own images: one pasted from a web page would point off the device
	parseHTML: () => [{ tag: 'img[src^="img:"]' }],

	addOptions() {
		return { ...this.parent?.(), onText: () => {} };
	},

	addNodeView() {
		const { onText } = this.options;
		return ({ node }) => {
			const dom = document.createElement('div');
			dom.setAttribute('data-image', '');
			let shown: PMNode = node;
			// which load is current: an older one finishing late changes nothing
			let loads = 0;
			let gone = false;
			let stopWaiting = () => {};
			let actions: { el: HTMLElement; close: () => void } | null = null;
			const clear = () => {
				actions?.close();
				actions = null;
				dom.replaceChildren();
			};

			const missing = () => {
				clear();
				dom.setAttribute('data-image-missing', '');
			};
			const show = async (n: PMNode, load: number) => {
				const id = idOf(n.attrs.src);
				const url = id && (await imageUrl(id));
				if (gone || load !== loads) return;
				if (!url) return missing();
				stopWaiting();
				const img = document.createElement('img');
				img.src = url;
				img.alt = typeof n.attrs.alt === 'string' ? n.attrs.alt : '';
				dom.removeAttribute('data-image-missing');
				clear();
				actions = textActions(id, onText);
				dom.append(img, actions.el);
			};
			const load = (n: PMNode) => {
				shown = n;
				const mine = ++loads;
				stopWaiting();
				clear();
				dom.removeAttribute('data-image-missing');
				const id = idOf(n.attrs.src);
				if (id) {
					const off = onImageArrived((arrived) => {
						if (arrived === id) void show(n, mine);
					});
					stopWaiting = () => {
						off();
						stopWaiting = () => {};
					};
				}
				void show(n, mine);
			};
			load(node);

			return {
				dom,
				update: (n) => {
					if (n.type !== node.type) return false;
					if (n.attrs.src !== shown.attrs.src || n.attrs.alt !== shown.attrs.alt) load(n);
					else shown = n;
					return true;
				},
				// the Text button and its offer are the view's own, not the editor's
				stopEvent: (e) => !!actions?.el.contains(e.target as Node),
				destroy: () => {
					gone = true;
					stopWaiting();
					actions?.close();
				}
			};
		};
	}
});
