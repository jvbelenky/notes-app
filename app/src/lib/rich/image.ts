// An image in a note: `img:<id>`, shown from this device's store, or a grey box until it is here.
import Image from '@tiptap/extension-image';
import type { Node as PMNode } from '@tiptap/pm/model';
import { imageUrl, onImageArrived } from '../images/store';

const idOf = (src: unknown): string | null =>
	typeof src === 'string' && src.startsWith('img:') ? src.slice(4) : null;

export const NoteImage = Image.extend({
	// only this app's own images: one pasted from a web page would point off the device
	parseHTML: () => [{ tag: 'img[src^="img:"]' }],

	addNodeView() {
		return ({ node }) => {
			const dom = document.createElement('div');
			dom.setAttribute('data-image', '');
			let shown: PMNode = node;
			// which load is current: an older one finishing late changes nothing
			let loads = 0;
			let gone = false;
			let stopWaiting = () => {};

			const missing = () => {
				dom.replaceChildren();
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
				dom.replaceChildren(img);
			};
			const load = (n: PMNode) => {
				shown = n;
				const mine = ++loads;
				stopWaiting();
				dom.replaceChildren();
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
				destroy: () => {
					gone = true;
					stopWaiting();
				}
			};
		};
	}
});
