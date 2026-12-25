# Usage heat map

The heat map estimates how busy each road and facility is, by hour, day of the week and month. It is an estimate made from assumptions, not a measurement.

1. The number of residents comes from the number of plots and the persons for each home (4.5 unless changed).
2. Each facility has a kind of use, for example daily shopping, play or an event hall. For each kind there is a share of residents who go, visits a week and hours of the day (`src/engine/usageProfiles.js`).
3. Trips run from each plot to the facilities along the shortest way by road. Nearer places get more visits. Trips through the gate are added.
4. Trips are added up for each stretch of road and compared with the average of the colony. Busy, usual and quiet are therefore relative to this colony.
5. The calculation is repeated with lower and higher values. Where the answer changes, the result is marked as uncertain.

Most of the starting values are drafted estimates. If you have the entry log or bookings of a real colony, use them instead of these. What is not modelled, such as parking at homes, is shown as unknown.
