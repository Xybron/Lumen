/** Picks a font by its name in the list that a font field opens, and closes that list again. */
export async function pickFont(page, field, name) {
  await field.click();
  const search = page.getByRole('combobox', { name: 'Search fonts', exact: true });
  await search.fill(name);
  await page.getByRole('listbox', { name: 'Fonts', exact: true }).getByRole('option', { name, exact: true }).click();
  await search.press('Escape'); await search.waitFor({ state: 'hidden' });
}
