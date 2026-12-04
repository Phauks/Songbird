// The top bar's alerts list (src/lib/ui/AlertsMenu.svelte): open or closed, and the alert to
// show first. A queue row's "Not ready" opens it on that song's alert.

class AlertsPanel {
	open = $state(false);
	/** The alert to scroll to and outline when the list opens; null for none. */
	focus = $state<string | null>(null);

	show(alertId: string | null = null) {
		this.focus = alertId;
		this.open = true;
	}

	close() {
		this.open = false;
		this.focus = null;
	}

	toggle() {
		if (this.open) this.close();
		else this.show();
	}
}

export const alertsPanel = new AlertsPanel();
