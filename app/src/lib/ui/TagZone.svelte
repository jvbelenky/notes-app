<script lang="ts">
	import type { ZonePlace } from '../gestures/pointer';
	import { ICON } from './icons';

	let { place, hot }: { place: ZonePlace; hot: boolean } = $props();
</script>

<div
	class="tag-zone"
	class:hot
	data-tagzone
	style:left={place ? place.left + 'px' : null}
	style:width={place ? place.width + 'px' : null}
>
	{@html ICON.tag}<span>Tag</span>
</div>

<style>
	.tag-zone {
		position: fixed;
		z-index: 45;
		top: calc(10px + env(safe-area-inset-top, 0px));
		left: 50%;
		transform: translateX(-50%);
		width: min(340px, calc(100% - 24px));
		height: 64px;
		box-sizing: border-box;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 9px;
		border-radius: 18px;
		border: 2px dashed var(--t-blue);
		font-size: 16px;
		font-weight: 700;
		background: color-mix(in srgb, var(--t-blue) 14%, var(--panel));
		color: color-mix(in srgb, var(--t-blue) 75%, var(--tag-ink-base));
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
		animation: zone-in 0.16s ease-out;
	}
	/* the icon and label never take the drag from the zone */
	.tag-zone > :global(*) {
		pointer-events: none;
	}
	.tag-zone :global(svg.i) {
		width: 22px;
		height: 22px;
	}
	.tag-zone.hot {
		border-style: solid;
		background: color-mix(in srgb, var(--t-blue) 30%, var(--panel));
	}
	@keyframes zone-in {
		from {
			transform: translate(-50%, -24px);
			opacity: 0;
		}
	}
</style>
