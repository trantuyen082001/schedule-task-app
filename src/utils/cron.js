const { parseExpression } = require('cron-parser');

function nextCronRun(expr, from) {
  return parseExpression(expr, { currentDate: from }).next().toDate().toISOString();
}

function isValidCron(expr) {
  try {
    nextCronRun(expr, new Date());
    return true;
  } catch {
    return false;
  }
}

module.exports = { nextCronRun, isValidCron };
