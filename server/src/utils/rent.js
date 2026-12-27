// Rent-schedule calculations, UTC month periods, and unpaid-period helpers.
export function getRentPeriods(lease) {
  const startDate = new Date(lease.startDate);
  const endDate = new Date(lease.endDate);
  const firstPeriodMonth = startDate.getUTCDate() === 1 ? 0 : 1;
  const periodStart = new Date(Date.UTC(
    startDate.getUTCFullYear(),
    startDate.getUTCMonth() + firstPeriodMonth,
    1
  ));
  const periods = [];

  while (periodStart < endDate) {
    periods.push({
      period: periodStart.toISOString().slice(0, 7),
      dueDate: new Date(periodStart)
    });
    periodStart.setUTCMonth(periodStart.getUTCMonth() + 1);
  }

  return periods;
}

export function rentDeadlinePassed(dueDate, now = new Date()) {
  const deadlineEnd = new Date(dueDate);
  deadlineEnd.setUTCDate(deadlineEnd.getUTCDate() + 1);
  return now >= deadlineEnd;
}

export function buildRentSchedule(lease, paidByPeriod, now = new Date()) {
  let outstandingBalance = 0;
  let overdueBalance = 0;
  let overdueCount = 0;
  let nextRentDue = null;

  for (const { period, dueDate } of getRentPeriods(lease)) {
    const paid = paidByPeriod.get(period) ?? 0;
    const amount = Math.max(0, lease.monthlyRent - paid);
    if (amount === 0) continue;

    if (dueDate <= now) outstandingBalance += amount;
    if (rentDeadlinePassed(dueDate, now)) {
      overdueBalance += amount;
      overdueCount += 1;
    }

    if (!nextRentDue) {
      nextRentDue = {
        period,
        amount,
        dueDate,
        status: rentDeadlinePassed(dueDate, now) ? 'overdue' : dueDate <= now ? 'due' : 'upcoming'
      };
    }
  }

  return { outstandingBalance, overdueBalance, overdueCount, nextRentDue };
}
// Rent-schedule calculations, UTC month periods, and unpaid-period helpers.
