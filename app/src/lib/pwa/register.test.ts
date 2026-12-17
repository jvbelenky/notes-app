import { describe, expect, it, vi } from 'vitest';
import { keepFresh, type FreshEnv } from './register';

type Listener = () => void;

function fakeEnv(opts: { waiting?: boolean; hidden?: boolean } = {}) {
	const posted: unknown[] = [];
	const worker = (state = 'installed') => {
		const w = {
			state,
			onstatechange: null as Listener | null,
			postMessage: (m: unknown) => posted.push(m)
		};
		return w;
	};
	const reg = {
		waiting: opts.waiting ? worker() : null,
		installing: null as ReturnType<typeof worker> | null,
		onupdatefound: null as Listener | null,
		update: vi.fn(async () => {})
	};
	const docListeners: Listener[] = [];
	const swListeners: Listener[] = [];
	const env = {
		reg,
		hasController: true,
		doc: {
			visibilityState: opts.hidden ? 'hidden' : 'visible',
			addEventListener: (_: 'visibilitychange', f: Listener) => docListeners.push(f)
		},
		onControllerChange: (f: Listener) => swListeners.push(f),
		reload: vi.fn(),
		beforeReload: vi.fn(async () => {}),
		every: vi.fn()
	};
	const fresh: FreshEnv = {
		reg: env.reg,
		hasController: () => env.hasController,
		doc: env.doc,
		onControllerChange: env.onControllerChange,
		reload: env.reload,
		beforeReload: env.beforeReload,
		every: env.every
	};
	return {
		env,
		fresh,
		posted,
		worker,
		setVisibility(v: 'hidden' | 'visible') {
			env.doc.visibilityState = v;
			docListeners.forEach((f) => f());
		},
		controllerChanged() {
			swListeners.forEach((f) => f());
		}
	};
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('keepFresh', () => {
	it('a version already waiting at start is taken at once', async () => {
		const t = fakeEnv({ waiting: true });
		keepFresh(t.fresh);
		await tick();
		expect(t.posted).toEqual([{ type: 'skip-waiting' }]);
		t.controllerChanged();
		expect(t.env.reload).toHaveBeenCalledOnce();
	});

	it('a version found while in use waits for the app to be hidden', async () => {
		const t = fakeEnv();
		keepFresh(t.fresh);
		const w = t.worker('installing');
		t.env.reg.installing = w;
		t.env.reg.onupdatefound?.();
		w.state = 'installed';
		t.env.reg.waiting = w;
		w.onstatechange?.();
		await tick();
		expect(t.posted).toEqual([]);
		t.setVisibility('hidden');
		await tick();
		expect(t.env.beforeReload).toHaveBeenCalledOnce();
		expect(t.posted).toEqual([{ type: 'skip-waiting' }]);
		t.controllerChanged();
		expect(t.env.reload).toHaveBeenCalledOnce();
	});

	it('saves before switching', async () => {
		const t = fakeEnv({ waiting: true, hidden: true });
		const order: string[] = [];
		t.env.beforeReload.mockImplementation(async () => {
			order.push('save');
		});
		t.fresh.reg.waiting!.postMessage = () => order.push('switch');
		keepFresh(t.fresh);
		await tick();
		expect(order).toEqual(['save', 'switch']);
	});

	it('coming back to the screen checks for a new version', () => {
		const t = fakeEnv();
		keepFresh(t.fresh);
		t.env.reg.update.mockClear();
		t.setVisibility('hidden');
		t.setVisibility('visible');
		expect(t.env.reg.update).toHaveBeenCalledOnce();
	});

	it('checks again on a timer', () => {
		const t = fakeEnv();
		keepFresh(t.fresh);
		expect(t.env.every).toHaveBeenCalledOnce();
		t.env.reg.update.mockClear();
		(t.env.every.mock.calls[0][0] as () => void)();
		expect(t.env.reg.update).toHaveBeenCalledOnce();
	});

	it('a switch made by another tab reloads this one only once it is hidden', () => {
		const t = fakeEnv();
		keepFresh(t.fresh);
		t.controllerChanged();
		expect(t.env.reload).not.toHaveBeenCalled();
		t.setVisibility('hidden');
		expect(t.env.reload).toHaveBeenCalledOnce();
	});

	it('the first install taking control is not a switch and never reloads', () => {
		const t = fakeEnv();
		t.env.hasController = false;
		keepFresh(t.fresh);
		t.env.hasController = true;
		t.controllerChanged();
		t.setVisibility('hidden');
		expect(t.env.reload).not.toHaveBeenCalled();
	});

	it('the first install (no old version) never reloads', async () => {
		const t = fakeEnv({ waiting: true });
		t.env.hasController = false;
		keepFresh(t.fresh);
		await tick();
		expect(t.posted).toEqual([]);
	});
});
