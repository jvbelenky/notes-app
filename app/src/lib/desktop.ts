/** True inside the Tauri desktop shell. */
export const isDesktop = (): boolean => '__TAURI_INTERNALS__' in window;

/** Loaded on demand, so the browser bundle never carries the plugin. */
const plugin = () => import('@tauri-apps/plugin-autostart');

export const startAtLogin = {
	async get(): Promise<boolean> {
		return (await plugin()).isEnabled();
	},
	async set(on: boolean): Promise<void> {
		const p = await plugin();
		await (on ? p.enable() : p.disable());
	}
};
