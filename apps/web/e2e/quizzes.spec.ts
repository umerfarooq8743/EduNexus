import { expect, test, type Locator, type Page } from '@playwright/test';
import { login, storageFor, unique, waitForTable } from './helpers';

const STUDENT = 'student@crescent.demo';

async function selectByText(select: Locator, text: string | RegExp) {
  await expect(select.locator('option', { hasText: text }).first()).toBeAttached();
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  await select.selectOption(value);
}

/** The newest matching toast (an earlier identical toast may still be on screen). */
const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

test.describe.serial('online quiz: question bank → quiz → student attempt → marking', () => {
  const tag = unique('');
  const bankQuestion = `${tag} What is 7 × 8?`;
  const quizTitle = `Times tables ${tag}`;
  let quizUrl = '';

  test('a teacher adds a question to the bank', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('teacher') });
    await page.goto('/quizzes/bank');
    await waitForTable(page);
    await page.getByRole('button', { name: 'New question' }).click();
    const dialog = page.getByRole('dialog');
    await selectByText(dialog.getByLabel('Subject'), 'Mathematics');
    await selectByText(dialog.getByLabel('Class'), 'Grade 5');
    await dialog.getByLabel('Difficulty').selectOption('EASY');
    await dialog.getByLabel('Question', { exact: true }).fill(bankQuestion);
    await dialog.getByLabel('Option 1', { exact: true }).fill('54');
    await dialog.getByLabel('Option 2', { exact: true }).fill('56');
    await dialog.getByLabel('Option 2 is correct').click();
    await dialog.getByRole('button', { name: 'Add to bank' }).click();
    await expect(toast(page, 'Question added to the bank')).toBeVisible();
    await page.getByPlaceholder(/Search/).fill(tag);
    await expect(page.getByText(bankQuestion)).toBeVisible();
    await page.close();
  });

  test('the teacher builds a quiz from new and bank questions and publishes it', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('teacher') });
    await page.goto('/quizzes');
    await waitForTable(page);
    await page.getByRole('button', { name: 'New quiz' }).click();
    const dialog = page.getByRole('dialog');
    await selectByText(dialog.getByLabel('Section'), 'Grade 5 – A');
    await expect(dialog.getByLabel('Subject')).not.toHaveValue('');
    await dialog.getByLabel('Title').fill(quizTitle);
    await dialog.getByLabel('Time limit (minutes)').fill('15');
    await dialog.getByRole('button', { name: 'Create quiz' }).click();

    await expect(page).toHaveURL(/\/quizzes\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    quizUrl = new URL(page.url()).pathname;
    await expect(page.getByRole('heading', { name: quizTitle })).toBeVisible();
    await expect(page.getByText('Draft', { exact: true })).toBeVisible();

    // A quiz cannot be published without questions.
    await expect(page.getByText('No questions yet')).toBeVisible();

    // True / false question.
    await page.getByRole('button', { name: 'Add question' }).click();
    let q = page.getByRole('dialog');
    await q.getByLabel('Question type').selectOption('TRUE_FALSE');
    await q.getByLabel('Question', { exact: true }).fill('The sun rises in the east.');
    await q.getByRole('button', { name: 'True', exact: true }).click();
    await q.getByRole('button', { name: 'Add question' }).click();
    await expect(toast(page, 'Question added')).toBeVisible();

    // Short answer with no accepted answers: the teacher marks it.
    await page.getByRole('button', { name: 'Add question' }).click();
    q = page.getByRole('dialog');
    await q.getByLabel('Question type').selectOption('SHORT_ANSWER');
    await q.getByLabel('Marks').fill('2');
    await q.getByLabel('Question', { exact: true }).fill('Explain how you would check 7 × 8 without a calculator.');
    await q.getByRole('button', { name: 'Add question' }).click();
    await expect(page.getByRole('tab', { name: 'Questions (2)' })).toBeVisible();

    // From the bank.
    await page.getByRole('button', { name: 'Add from bank' }).click();
    q = page.getByRole('dialog');
    await q.getByLabel(`Pick: ${bankQuestion}`).click();
    await q.getByRole('button', { name: 'Add 1 question' }).click();
    await expect(toast(page, '1 question(s) added')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Questions (3)' })).toBeVisible();

    // Reordering works while the quiz is a draft.
    await page.getByRole('button', { name: 'Move question 3 up' }).click();
    await expect(page.getByRole('button', { name: 'Move question 3 up' })).toBeEnabled();

    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Publish' }).click();
    await expect(toast(page, 'Quiz published')).toBeVisible();
    await expect(page.getByText('Published', { exact: true })).toBeVisible();
    // Questions are locked once published.
    await expect(page.getByRole('button', { name: 'Add question' })).toHaveCount(0);
    await page.close();
  });

  test('the student takes the quiz: autosave, submit, objective answers marked at once', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await login(page, STUDENT);
    await expect(page).toHaveURL(/\/dashboard/);
    await page.goto('/quizzes');
    await expect(page.getByRole('heading', { name: 'My quizzes' })).toBeVisible();
    const card = page.locator('[data-slot="card"]').filter({ hasText: quizTitle });
    await expect(card.getByText('Open now', { exact: true })).toBeVisible();
    await expect(card.getByText('15 min')).toBeVisible();
    await card.getByRole('button', { name: 'Start quiz' }).click();

    await expect(page).toHaveURL(/\/quizzes\/attempts\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    await expect(page.getByRole('timer', { name: 'Time left' })).toContainText(/1[45]:\d\d/);
    await expect(page.getByText('0/3 answered')).toBeVisible();

    await page.getByRole('radio', { name: 'True' }).check();
    await page.getByRole('radio', { name: '56' }).check();
    await page.getByRole('textbox', { name: /check 7 × 8/ }).fill('Count up in eights: 8, 16, 24 … 56.');
    await expect(page.getByText('3/3 answered')).toBeVisible();
    await expect(page.getByText('All answers saved')).toBeVisible();

    // A reload resumes the same attempt with the saved answers.
    await page.reload();
    await expect(page.getByRole('radio', { name: '56' })).toBeChecked();
    await expect(page.getByRole('textbox', { name: /check 7 × 8/ })).toHaveValue(/Count up in eights/);

    await page.getByRole('button', { name: 'Submit quiz' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Submit' }).click();
    await expect(toast(page, 'Quiz submitted')).toBeVisible();
    await expect(page.getByText('2/4', { exact: true })).toBeVisible();
    await expect(page.getByText('1 answer(s) still to be marked')).toBeVisible();
    // The answer key stays hidden until the quiz closes.
    await expect(page.getByText(/Correct answers are shown after the quiz closes/)).toBeVisible();
    await expect(page.getByLabel('Correct answer')).toHaveCount(0);

    // Only one attempt is allowed.
    await page.goto('/quizzes');
    const after = page.locator('[data-slot="card"]').filter({ hasText: quizTitle });
    await expect(after.getByText('Attempts 1/1')).toBeVisible();
    await expect(after.getByRole('button', { name: /Start quiz|Try again/ })).toHaveCount(0);
    await expect(after.getByRole('link', { name: 'View my answers' })).toBeVisible();
    await context.close();
  });

  test('the teacher marks the written answer and sees the analysis', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('teacher') });
    await page.goto(`${quizUrl}?tab=results`);
    const row = page.getByRole('row').filter({ hasText: 'Areeba' });
    await row.getByRole('link', { name: 'Mark 1' }).click();

    await expect(page).toHaveURL(/\/quizzes\/attempts\/[0-9a-f-]{36}$/);
    await expect(page.getByText('Count up in eights')).toBeVisible();
    await page.getByLabel('Marks for question 3').fill('3');
    await page.getByRole('button', { name: 'Save marks' }).click();
    await expect(toast(page, 'Question 3 is worth at most 2 marks.')).toBeVisible();

    await page.getByLabel('Marks for question 3').fill('1.5');
    await page.getByRole('button', { name: 'Save marks' }).click();
    await expect(toast(page, 'Marks saved')).toContainText('3.5/4');
    await expect(page.getByText('3.5/4', { exact: true })).toBeVisible();
    await expect(page.getByText(/still to be marked/)).toHaveCount(0);

    await page.getByRole('link', { name: 'Results', exact: true }).click();
    await expect(page).toHaveURL(/\?tab=results$/);
    await expect(page.getByRole('row').filter({ hasText: 'Areeba' })).toContainText('3.5/4');
    await page.close();
  });

  test('closing the quiz reveals the answer key to the student', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('teacher') });
    await page.goto(quizUrl);
    await page.getByRole('button', { name: 'Close now' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Close quiz' }).click();
    await expect(toast(page, 'Quiz closed')).toBeVisible();
    await expect(page.getByText('Closed', { exact: true })).toBeVisible();
    await page.close();

    const context = await browser.newContext();
    const student = await context.newPage();
    await login(student, STUDENT);
    await expect(student).toHaveURL(/\/dashboard/);
    await student.goto('/quizzes');
    const card = student.locator('[data-slot="card"]').filter({ hasText: quizTitle });
    await card.getByRole('link', { name: 'View my answers' }).click();
    await expect(student.getByText('3.5/4', { exact: true })).toBeVisible();
    await expect(student.getByLabel('Correct answer').first()).toBeVisible();
    await expect(student.getByText(/Correct answers are shown after/)).toHaveCount(0);
    await context.close();
  });
});
