/** Demo role assignments. The login has no passwords: it only exists to try the policies. */
export const demoRoles: Record<string, string[]> = {
  dad: ['owner'],
  neighbor: ['owner'],
  grandma: ['operator'],
  babysitter: ['guest'],
  former_babysitter: ['guest'],
};
