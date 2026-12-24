<script setup lang="ts">
// The reviewer's guide, on the review page: what to check, how to decide,
// what happens to a review after, and what it pays (config.ysws.reviewPay,
// from /api/review/home).
defineProps<{ pay: { coins: number; longHours: number; longBonus: number; qualityBonus: number } }>();
</script>

<template>
  <details class="panel review-guide">
    <summary>How to review</summary>
    <div class="guide-body">
      <h3>1. Open a ship</h3>
      <p>Start with the oldest ship in the queue. Nobody else can review a ship while you have it open, so leave the page if you step away.</p>

      <h3>2. Check the ship</h3>
      <ul>
        <li>Play the game on the Overview tab, and check that it starts and runs.</li>
        <li>Read the devlogs, and check that they match what is in the game.</li>
        <li>Look at the Code tab, the History tab, and the tracked hours on the Overview tab. The hours should fit the work that you see.</li>
        <li>Check the screenshot under “Before you approve”. It should be of the running game, not artwork.</li>
      </ul>

      <h3>3. Decide</h3>
      <ul>
        <li>Choose <b>Approve</b> when you can tick every check. The hours start at what Hackatime tracked. If you approve fewer hours, say why. When in doubt, approve fewer. Write the specific technical features that took real work. If the game was shipped before, you can start from what its last review said and add what’s new. In your justification notes, write what you checked and why the hours fit. The notes from earlier ships are there to read, but write new ones for each ship. The maker doesn’t see those two fields.</li>
        <li>Choose <b>Needs changes</b> when the game doesn’t run, the screenshot isn’t of the running game, or the devlogs and code don’t match the hours. Tell the maker what to fix before they ship again.</li>
        <li>Choose <b>Send to an admin</b> when you aren’t sure how to decide a ship.</li>
        <li>Choose <b>Report fraud</b> when the hours or code look like cheating. Don’t send the ship back to the maker, so that it stays in review for an admin.</li>
      </ul>

      <h3>4. An admin checks your review</h3>
      <p>Your decision doesn’t go to the maker straight away. An admin checks your review, may change it, and then sends the decision out. They grade your review as Accepted, High quality, or Not accepted, and you can read their feedback under “Your reviews”. An admin can also put the ship back in the queue; when they do, your review doesn’t count.</p>

      <h3>What you earn</h3>
      <ul>
        <li>You earn {{ pay.coins }} {{ pay.coins === 1 ? 'coin' : 'coins' }} for each review that an admin accepts.</li>
        <li>You earn {{ pay.longBonus }} more when the ship has over {{ pay.longHours }} hours.</li>
        <li>You earn {{ pay.qualityBonus }} more when an admin marks your review high quality.</li>
        <li>You earn nothing when an admin doesn’t accept your review or puts the ship back in the queue.</li>
      </ul>

      <p class="fine guide-nda">You need a signed Hack Club NDA to review. Everything that you see here is confidential, so don’t share it.</p>
    </div>
  </details>
</template>

<style scoped>
.review-guide[open] > summary {
  margin-bottom: 12px;
  padding-bottom: 8px;
  border-bottom: 1px dashed var(--dash);
}
.guide-body {
  max-width: 72ch;
}
.guide-body h3 {
  margin-top: 14px;
  margin-bottom: 4px;
}
.guide-body h3:first-child {
  margin-top: 0;
}
.guide-body p + p {
  margin-top: 6px;
}
.guide-body ul {
  margin: 4px 0 0;
}
.guide-body li + li {
  margin-top: 4px;
}
.guide-nda {
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px dashed var(--dash);
}
</style>
