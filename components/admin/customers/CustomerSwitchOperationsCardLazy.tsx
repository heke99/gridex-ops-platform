'use client'

import dynamic from 'next/dynamic'

// Delen ligger i en egen JavaScript-fil, så att sidan håller gränsen i quality/performance-budgets.json.
// Servern renderar det som förut.
export default dynamic(() => import('./CustomerSwitchOperationsCard'))
