/* Steps the recipes in screens/ share. They act on what is on screen (roles and names), so a recipe
 * breaks when a person could no longer do it either. */

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** Loads one of the bundled example logos through the dialog on Preview. */
export async function example(page, name) {
  await page
    .getByRole('button', { name: /example logo/i })
    .filter({ visible: true })
    .first()
    .click()
  const dialog = page.getByRole('dialog', { name: 'Example logos' })
  await dialog.getByRole('button', { name: new RegExp(`^${name}`) }).click()
  await dialog.waitFor({ state: 'hidden' })
}

/** Switches studio the way a person does, keeping the session. Labels: Preview, Cleanup, … */
export async function tab(page, label) {
  const link = page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: label })
  if (await link.isVisible()) await link.click()
  else {
    await page.getByRole('button', { name: 'Open menu' }).click()
    await page.getByRole('dialog').getByRole('link', { name: label }).filter({ visible: true }).click()
  }
}

/** Preview with an example loaded, then the given tab. */
export const start = (name, label) => async (page) => {
  await example(page, name)
  if (label) await tab(page, label)
}
