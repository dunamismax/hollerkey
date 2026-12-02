<script lang="ts">
	// The terms (P3.5, in plain words, Q-20): free software as it is, voice
	// for adults, and how reports work (Q-19).
	import { resolve } from '$app/paths';
	import PublicPage from '#lib/site/PublicPage.svelte';
	import {
		POLICIES_UPDATED,
		REPORT_REVIEW_DAYS,
		REPORT_WINDOW_HOURS,
		REPORTS_TO_SUSPEND,
		SOURCE,
		SUSPENSION_HOURS
	} from '#lib/site/policies.ts';
	import { HEADING, LIST } from '#lib/site/text.ts';

	// Written by scripts/third-party.js with every client build (P7.2).
	const NOTICES = '/third-party-notices.txt';
</script>

<PublicPage path="/terms">
	<p class="text-paper">
		HollerKey is free: no price, no ads, no paid tier. Using it means agreeing to these few terms.
	</p>
	<p class="text-s">Last changed {POLICIES_UPDATED}.</p>

	<section aria-labelledby="as-is" class="flex flex-col gap-3">
		<h2 id="as-is" class={HEADING}>As it is</h2>
		<p>
			HollerKey is free software under the GNU General Public License, version 3 or later, and the
			service at hollerkey.com is run by one person in their own time. It comes as it is, with no
			promise that it will always be up, or that a room will always connect. Do not rely on it for
			an emergency: call your local emergency number.
		</p>
		<p>
			The free code its pages are built with, and each one’s licence, are in its
			<a href={NOTICES} rel="external">third-party notices</a>.
		</p>
	</section>

	<section aria-labelledby="conduct" class="flex flex-col gap-3">
		<h2 id="conduct" class={HEADING}>How to behave</h2>
		<ul class={LIST}>
			<li>HollerKey is for adults, 18 or older.</li>
			<li>
				No harassment, threats or hate, nothing sexual involving anyone under 18, and nothing that
				breaks the law where you are.
			</li>
			<li>Do not try to break the service, flood it, or get into rooms you were not invited to.</li>
			<li>Do not record people without their consent.</li>
		</ul>
	</section>

	<section aria-labelledby="reports" class="flex flex-col gap-3">
		<h2 id="reports" class={HEADING}>Reports and suspensions</h2>
		<p>
			Anyone in a room can mute or block someone for themselves, and the host can remove someone
			from the room. You can report someone from their name in the room. If {REPORTS_TO_SUSPEND} people
			report the same person from {REPORTS_TO_SUSPEND} different rooms and {REPORTS_TO_SUSPEND} different
			networks within {REPORT_WINDOW_HOURS} hours, that person cannot speak in voice for {SUSPENSION_HOURS}
			hours; they can still listen. Because voice is end-to-end encrypted and never recorded, nobody can
			review what was said: a report is a report of a person, not of words.
		</p>
		<p>
			Open reports on the issue trackers (see <a href={resolve('/support')}>Support</a>) are
			reviewed within {REPORT_REVIEW_DAYS} days.
		</p>
	</section>

	<section aria-labelledby="changes" class="flex flex-col gap-3">
		<h2 id="changes" class={HEADING}>Changes</h2>
		<p>
			These terms change when HollerKey does, and the date above says when. Every change is in the
			code’s <a href={SOURCE} rel="external">public history</a>. See also
			<a href={resolve('/privacy')}>Privacy</a>.
		</p>
	</section>
</PublicPage>
