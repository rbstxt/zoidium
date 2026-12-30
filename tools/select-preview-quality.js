"use strict";

async function selectPreviewQuality(page, value) {
  // A notice can lie over the quality menu. Report it, then clear the way.
  const notice = page.locator(".zoidium-project-toast.is-visible");
  if (await notice.isVisible()) {
    console.log("NOTICE " + (await notice.innerText()).replace(/\s+/g, " "));
    await notice.getByRole("button", { name: "Dismiss notification" }).click();
  }
  const quality = page.locator('[aria-label="Preview quality"]');
  if (await quality.evaluate(element => element.tagName === "SELECT")) return quality.selectOption(value);
  const overflow = page.locator(".zoidium-player-plus-overflow");
  if (!await quality.isVisible()) await overflow.click();
  await quality.click();
  const label = value === "1" ? "Full quality" : "1/8 quality";
  await page.getByRole("menuitemradio", { name: label }).click();
  if (await overflow.getAttribute("aria-expanded") === "true") await overflow.click();
}

module.exports = { selectPreviewQuality };
