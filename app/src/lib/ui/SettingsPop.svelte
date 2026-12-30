<script lang="ts">
	import { app } from '../state/app.svelte';
	import { formatDate } from '../model/date';
	import { pushKeyLayer } from '../keys';
	import type { SyncSetup } from '../sync/setup';
	import { isDesktop, startAtLogin, updates } from '../desktop';

	let {
		onclose,
		sync = null,
		syncUrl = ''
	}: { onclose: () => void; sync?: SyncSetup | null; syncUrl?: string } = $props();

	const desktop = isDesktop();
	let atLogin = $state(false);
	if (desktop) void startAtLogin.get().then((on) => (atLogin = on));
	async function setAtLogin(on: boolean) {
		atLogin = on;
		try {
			await startAtLogin.set(on);
		} catch {
			atLogin = await startAtLogin.get().catch(() => !on);
		}
	}

	let version = $state('');
	let updating = $state<'idle' | 'busy' | 'current' | 'failed'>('idle');
	if (desktop) void updates.version().then((v) => (version = v));
	const UPDATE_LABEL = {
		idle: 'Update',
		busy: 'Updating…',
		current: 'Up to date',
		failed: 'Could not update'
	};
	async function update() {
		if (updating === 'busy') return;
		updating = 'busy';
		try {
			// an update restarts the app: typing goes to storage first
			await app.flush();
			updating = (await updates.now()) ? 'busy' : 'current';
		} catch {
			updating = 'failed';
		}
		if (updating !== 'busy') setTimeout(() => (updating = 'idle'), 3000);
	}

	let passphrase = $state('');
	let busy = $state(false);
	/** The last Connect could not reach the server. */
	let unreachable = $state(false);
	const connected = $derived(app.sync.status !== 'off' && app.sync.status !== 'refused');
	/** Sync is stored as on: refused mid-use, it can still be turned off. */
	let storedOn = $state(false);
	$effect(() => {
		void app.sync.status;
		void sync?.isOn().then((on) => (storedOn = on));
	});

	async function connect(e: SubmitEvent) {
		e.preventDefault();
		if (!sync || busy || !passphrase) return;
		busy = true;
		unreachable = false;
		try {
			const result = await sync.connect(passphrase);
			unreachable = result === 'offline';
			if (result === 'on') passphrase = '';
		} finally {
			busy = false;
		}
	}

	async function disconnect() {
		if (!sync || busy) return;
		busy = true;
		try {
			await sync.disconnect();
		} finally {
			busy = false;
		}
	}

	// Claude: a one-time code, hidden again once it has run out
	const CODE_SHOWN = 10 * 60_000;
	const mcpUrl = $derived(syncUrl.replace(/\/+$/, '') + '/mcp');
	let code = $state('');
	let claude = $state<'idle' | 'busy' | 'failed'>('idle');
	let codeTimer: ReturnType<typeof setTimeout> | undefined;
	const CLAUDE_LABEL = { idle: 'Connect', busy: 'Connect', failed: 'Could not connect' };
	function hideCode() {
		clearTimeout(codeTimer);
		code = '';
	}
	async function pair() {
		if (!sync || claude === 'busy') return;
		claude = 'busy';
		try {
			code = await sync.pairClaude();
			clearTimeout(codeTimer);
			codeTimer = setTimeout(hideCode, CODE_SHOWN);
			claude = 'idle';
		} catch {
			claude = 'failed';
			setTimeout(() => (claude = 'idle'), 3000);
		}
	}
	async function unpair() {
		if (!sync || claude === 'busy') return;
		claude = 'busy';
		try {
			await sync.disconnectClaude();
			hideCode();
			claude = 'idle';
		} catch {
			claude = 'failed';
			setTimeout(() => (claude = 'idle'), 3000);
		}
	}
	const copy = (text: string) => void navigator.clipboard?.writeText(text).catch(() => {});
	$effect(() => {
		if (!connected) hideCode();
		return () => clearTimeout(codeTimer);
	});

	const DEFAULT_FORMAT = 'MMM D, h:mm A';
	const FORMATS = [
		'MMM D, h:mm A',
		'YYYY-MM-DD HH:mm',
		'ddd D MMM, HH:mm',
		'M/D/YY h:mma',
		'D.M. HH:mm'
	];
	const THEMES = [
		['system', 'System'],
		['light', 'Light'],
		['dark', 'Dark']
	] as const;
	const SNOOZED = [
		['fade', 'Fade'],
		['tuck', 'Tuck away']
	] as const;

	let fmt = $state(app.ui.dateFormat);
	let pop: HTMLElement;

	// desktop: opens from the gear outward, over the note pane
	$effect(() => {
		const gear = document.querySelector<HTMLElement>('[data-tabbar] [data-settings-btn]');
		if (!gear?.offsetParent || matchMedia('(max-width: 700px)').matches) return;
		const r = gear.getBoundingClientRect();
		pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px';
		pop.style.bottom = innerHeight - r.top + 6 + 'px';
	});
	const preview = $derived(formatDate(Date.now(), app.ui.dateFormat));

	$effect(() => {
		const off = pushKeyLayer((e) => {
			if (e.key !== 'Escape') return false;
			onclose();
			return true;
		});
		const away = (e: PointerEvent) => {
			const t = e.target as Element;
			if (!t.closest('[data-settings]') && !t.closest('[data-settings-btn]')) onclose();
		};
		window.addEventListener('pointerdown', away);
		return () => {
			off();
			window.removeEventListener('pointerdown', away);
		};
	});
</script>

<div class="pop" data-settings role="dialog" aria-label="Settings" bind:this={pop}>
	<div class="tw">
		<span>Theme</span>
		<div class="seg">
			{#each THEMES as [v, label]}
				<button aria-pressed={app.ui.theme === v} onclick={() => app.setUi('theme', v)}
					>{label}</button
				>
			{/each}
		</div>
	</div>
	<div class="tw">
		<span>Note text size <output>{app.ui.textSize}px</output></span>
		<input
			type="range"
			min="11"
			max="24"
			step="1"
			aria-label="Note text size"
			value={app.ui.textSize}
			oninput={(e) => app.setUi('textSize', +e.currentTarget.value)}
		/>
	</div>
	<div class="tw">
		<span>Date format</span>
		<input
			class="fmt-in"
			list="date-formats"
			autocomplete="off"
			spellcheck="false"
			aria-label="Date format"
			bind:value={fmt}
			oninput={() => app.setUi('dateFormat', fmt || DEFAULT_FORMAT)}
		/>
		<span class="fmt-prev" data-date-preview>{preview}</span>
		<datalist id="date-formats">
			{#each FORMATS as f}<option value={f}></option>{/each}
		</datalist>
	</div>
	<div class="tw">
		<span>Snoozed notes</span>
		<div class="seg" role="group" aria-label="Snoozed notes">
			{#each SNOOZED as [v, label]}
				<button
					aria-pressed={app.ui.snoozedNotes === v}
					onclick={() => app.setUi('snoozedNotes', v)}>{label}</button
				>
			{/each}
		</div>
	</div>
	<label class="cb">
		<input
			type="checkbox"
			checked={app.ui.showTypeIcon}
			onchange={(e) => app.setUi('showTypeIcon', e.currentTarget.checked)}
		/>
		Note-type icon
	</label>
	{#if desktop}
		<label class="cb">
			<input
				type="checkbox"
				checked={atLogin}
				onchange={(e) => setAtLogin(e.currentTarget.checked)}
			/>
			Start at login
		</label>
		<div class="tw">
			<span>Version {version}</span>
			<button class="btn" disabled={updating === 'busy'} onclick={update}
				>{UPDATE_LABEL[updating]}</button
			>
		</div>
	{/if}
	{#if sync}
		<div class="tw" role="group" aria-label="Sync">
			<span>Sync</span>
			{#if connected}
				<div class="sync">
					<button class="btn" disabled={busy} onclick={disconnect}>Disconnect</button>
				</div>
			{:else}
				<form class="sync" onsubmit={connect}>
					<input
						class="fmt-in pass"
						type="password"
						autocomplete="off"
						aria-label="Passphrase"
						bind:value={passphrase}
					/>
					<button class="btn" type="submit" disabled={busy || !passphrase}>Connect</button>
					{#if storedOn}
						<button class="btn" type="button" disabled={busy} onclick={disconnect}
							>Disconnect</button
						>
					{/if}
					{#if app.sync.status === 'refused'}
						<span class="sync-err">Wrong passphrase</span>
					{:else if unreachable}
						<span class="sync-off">Offline</span>
					{/if}
				</form>
			{/if}
		</div>
	{/if}
	{#if sync && connected}
		<div class="tw" role="group" aria-label="Claude">
			<span>Claude</span>
			<div class="sync">
				<button class="btn" disabled={claude === 'busy'} onclick={pair}
					>{CLAUDE_LABEL[claude]}</button
				>
				<button class="btn" disabled={claude === 'busy'} onclick={unpair}>Disconnect</button>
			</div>
			{#if code}
				<div class="copyable">
					<code class="code" data-claude-code>{code}</code>
					<button class="btn" onclick={() => copy(code)}>Copy</button>
				</div>
				<div class="copyable">
					<code class="url" data-claude-url>{mcpUrl}</code>
					<button class="btn" onclick={() => copy(mcpUrl)}>Copy</button>
				</div>
			{/if}
		</div>
	{/if}
</div>

<style>
	.pop {
		position: fixed;
		z-index: 50;
		left: 8px;
		bottom: 52px;
		background: var(--panel);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: 0 8px 28px rgba(0, 0, 0, 0.14);
		font-size: 13px;
		width: 296px;
		max-height: calc(100% - 80px);
		overflow: auto;
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 12px;
		box-sizing: border-box;
	}
	.tw {
		display: flex;
		flex-direction: column;
		gap: 5px;
	}
	.tw > span {
		font-size: 12.5px;
	}
	output {
		color: var(--muted);
		font-variant-numeric: tabular-nums;
		margin-left: 4px;
	}
	.seg {
		display: flex;
		border: 1px solid var(--line);
		border-radius: 6px;
		overflow: hidden;
	}
	.seg button {
		flex: 1;
		border: 0;
		background: transparent;
		padding: 4px 6px;
		font-size: 12px;
	}
	.seg button + button {
		border-left: 1px solid var(--line);
	}
	.seg button[aria-pressed='true'] {
		background: var(--fg);
		color: var(--bg);
	}
	.fmt-in {
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 5px 8px;
		background: var(--bg);
		font-family: var(--font-mono);
		font-size: 12.5px;
	}
	.fmt-in:focus {
		outline: none;
		border-color: var(--accent);
	}
	.fmt-prev {
		font-size: 12px;
		color: var(--muted);
		font-variant-numeric: tabular-nums;
	}
	.sync {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
	}
	.pass {
		flex: 1;
		min-width: 0;
		font-family: inherit;
	}
	.btn {
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 4px 10px;
		font-size: 12.5px;
		background: transparent;
	}
	.btn:hover {
		background: var(--hover);
	}
	.btn:disabled {
		opacity: 0.5;
		pointer-events: none;
	}
	.sync-err {
		font-size: 12px;
		color: var(--t-red);
	}
	.sync-off {
		font-size: 12px;
		color: var(--t-orange);
	}
	.copyable {
		display: flex;
		gap: 6px;
		align-items: center;
	}
	.code {
		font-family: var(--font-mono);
		font-size: 22px;
		letter-spacing: 0.08em;
		user-select: all;
	}
	.url {
		flex: 1;
		min-width: 0;
		font-family: var(--font-mono);
		font-size: 12px;
		color: var(--muted);
		overflow-wrap: anywhere;
		user-select: all;
	}
	.cb {
		display: flex;
		gap: 8px;
		align-items: center;
		font-size: 12.5px;
	}
	@media (max-width: 700px) {
		.pop {
			left: auto !important;
			bottom: auto !important;
			width: 270px;
			right: 8px;
			top: calc(48px + env(safe-area-inset-top, 0px));
			max-height: calc(100% - 60px - var(--tabh));
		}
	}
</style>
