<script lang="ts">
	import { pushKeyLayer } from '../keys';
	import { popover } from './popover';
	import { isPhone, shortDay, snoozeAt, snoozePresets, type SnoozeKey } from './noteActions';

	let {
		anchor,
		onpick,
		ondate,
		onclose
	}: {
		anchor: HTMLElement;
		onpick: (key: SnoozeKey) => void;
		ondate: (at: number) => void;
		onclose: () => void;
	} = $props();

	const phone = isPhone();
	const presets = snoozePresets(Date.now());
	const tomorrow = new Date(presets[0].at - new Date().getTimezoneOffset() * 60_000)
		.toISOString()
		.slice(0, 10);
	let el: HTMLElement;

	$effect(() => {
		if (!phone) return popover(el, anchor, onclose);
		return pushKeyLayer((e) => {
			if (e.key !== 'Escape') return false;
			onclose();
			return true;
		});
	});

	function pickDate(v: string) {
		const at = snoozeAt(v, Date.now());
		if (at) ondate(at);
	}
</script>

{#if phone}
	<div class="scrim" role="presentation" onpointerdown={onclose}></div>
{/if}
<div
	class={phone ? 'sheet' : 'pop'}
	role={phone ? 'dialog' : 'menu'}
	aria-label="Snooze"
	bind:this={el}
>
	{#each presets as p (p.key)}
		<button class="opt" role={phone ? undefined : 'menuitem'} onclick={() => onpick(p.key)}>
			<span>{p.label}</span><span class="d">{shortDay(p.at)}</span>
		</button>
	{/each}
	<div class="opt date">
		<span>Pick a date…</span>
		<input
			type="date"
			aria-label="Snooze date"
			min={tomorrow}
			onchange={(e) => pickDate(e.currentTarget.value)}
		/>
	</div>
</div>

<style>
	.pop,
	.sheet {
		position: fixed;
		z-index: 40;
		background: var(--panel);
		border: 1px solid var(--line);
		display: flex;
		flex-direction: column;
		box-sizing: border-box;
	}
	.pop {
		width: 230px;
		border-radius: 8px;
		box-shadow: 0 8px 28px rgba(0, 0, 0, 0.14);
		padding: 6px;
		font-size: 13px;
	}
	.sheet {
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 60;
		border-width: 1px 0 0;
		border-radius: 20px 20px 0 0;
		box-shadow: 0 -10px 30px rgba(0, 0, 0, 0.12);
		padding: 10px 12px calc(14px + env(safe-area-inset-bottom, 0px));
		font-size: 16px;
		animation: sheet-in 0.18s ease-out;
	}
	@keyframes sheet-in {
		from {
			transform: translateY(30px);
			opacity: 0;
		}
	}
	.scrim {
		position: fixed;
		inset: 0;
		z-index: 59;
		background: rgba(0, 0, 0, 0.25);
	}
	.opt {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		border: 0;
		background: transparent;
		color: var(--fg);
		font: inherit;
		text-align: left;
		padding: 6px;
		border-radius: 5px;
	}
	.sheet .opt {
		padding: 13px 10px;
		border-radius: 10px;
	}
	button.opt:hover {
		background: var(--hover);
	}
	.d {
		color: var(--muted);
		font-size: 0.9em;
		white-space: nowrap;
	}
	input[type='date'] {
		border: 1px solid var(--line);
		border-radius: 5px;
		padding: 4px 6px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
		font-size: 0.9em;
	}
</style>
