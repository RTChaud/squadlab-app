// Local club crests (assets/clubs/<club_uid>.png, 96×96 PNG), matched by FM
// club UID. Static app files: nothing is stored in snapshots or backups, and no
// remote request is ever made. UIDs not listed here use the initials placeholder.

export const CLUB_LOGO_UIDS = new Set([
  152, 154, 158, 185, 256, 284, 431, 460, 474, 505, 600, 602, 603, 609, 617, 618,
  622, 630, 639, 642, 649, 654, 665, 667, 671, 676, 679, 680, 685, 688, 691, 692,
  722, 728, 735, 740, 823, 826, 828, 844, 846, 856, 857, 858, 859, 862, 865, 866,
  867, 868, 871, 872, 875, 882, 886, 893, 901, 903, 906, 908, 909, 912, 914, 916,
  917, 920, 923, 944, 946, 947, 948, 960, 961, 966, 981, 982, 983, 992, 1013, 1028,
  1099, 1100, 1106, 1108, 1111, 1114, 1123, 1125, 1129, 1132, 1135, 1139, 1140, 1141, 1148, 1150,
  1155, 1174, 1177, 1179, 1293, 1421, 1455, 1478, 1487, 1489, 1567, 1637, 1661, 1664, 1680, 1685,
  1686, 1688, 1705, 1707, 1708, 1710, 1717, 1724, 1725, 1726, 1728, 1729, 1730, 1734, 1741, 1742,
  1747, 1754, 1773, 1777, 1845, 1868, 1871, 1894, 1970, 2005, 2047, 2061, 2096, 2194, 2199, 2201,
  2215, 2238, 121182, 121198, 121199, 814087, 879225, 1101591, 3800057, 91013387,
]);

/** URL of the local crest for a club UID (relative to the app base URL), or null. */
export function clubLogoUrl(uid) {
  return CLUB_LOGO_UIDS.has(Number(uid)) ? new URL(`assets/clubs/${Number(uid)}.png`, document.baseURI).href : null;
}
