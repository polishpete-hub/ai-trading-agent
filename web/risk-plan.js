// Read-only, single-trade worksheet. Never called by the execution engine.
export const CONTRACTS=Object.freeze({MNQ:{pointValue:2,tickSize:.25,cap:30},NQ:{pointValue:20,tickSize:.25,cap:3}});
export function planRisk(input){
  const spec=CONTRACTS[input?.symbol];
  const invalid=message=>({status:'invalid',message,contracts:null});
  if(!spec||!['long','short'].includes(input.direction))return invalid('Choose NQ or MNQ and a trade direction.');
  const keys=['entry','stop','target','riskBudget','equity','peakEquity','drawdownLimit','commissionPerSide','slippageTicks'];
  if(keys.some(k=>typeof input[k]!=='number'||!Number.isFinite(input[k])))return invalid('Enter all hypothetical prices, balances and cost assumptions.');
  const {entry,stop,target,riskBudget,equity,peakEquity,drawdownLimit,commissionPerSide,slippageTicks}=input;
  if([entry,stop,target,riskBudget,equity,peakEquity,drawdownLimit].some(x=>x<=0)||commissionPerSide<0||slippageTicks<0||!Number.isInteger(slippageTicks))return invalid('Prices, balances and budgets must be positive; costs cannot be negative and slippage uses whole ticks.');
  if(peakEquity<equity)return invalid('Peak equity cannot be below current equity.');
  if([entry,stop,target].some(x=>Math.abs(x/spec.tickSize-Math.round(x/spec.tickSize))>1e-7))return invalid('NQ/MNQ prices must use 0.25-point increments.');
  const direction=input.direction==='long'?1:-1,stopPoints=(entry-stop)*direction,targetPoints=(target-entry)*direction;
  if(stopPoints<=0||targetPoints<=0)return invalid('Place the stop on the losing side and the target on the profitable side of entry.');
  const floor=peakEquity-drawdownLimit,drawdownRoom=Math.max(0,equity-floor),availableRisk=Math.min(riskBudget,drawdownRoom);
  const modeledCosts=2*commissionPerSide+2*slippageTicks*spec.tickSize*spec.pointValue;
  const perContractRisk=stopPoints*spec.pointValue+modeledCosts,perContractReward=targetPoints*spec.pointValue-modeledCosts;
  if(![floor,drawdownRoom,availableRisk,modeledCosts,perContractRisk,perContractReward].every(Number.isFinite))return invalid('These values exceed the supported calculation range.');
  const riskContracts=Math.floor(availableRisk/perContractRisk),contracts=Math.min(spec.cap,riskContracts);
  return {status:contracts>0?'sized':'blocked',message:drawdownRoom===0?'At or below the hypothetical trailing floor. No remaining risk budget.':contracts===0?'One contract exceeds the available risk budget.':`Risk-only ceiling: ${contracts} ${input.symbol} contracts. Margin and other positions are not included.`,
    symbol:input.symbol,cap:spec.cap,pointValue:spec.pointValue,tickValue:spec.tickSize*spec.pointValue,stopPoints,targetPoints,floor,drawdownRoom,availableRisk,
    modeledCosts,perContractRisk,perContractReward,contracts,plannedLoss:contracts*perContractRisk,netAtTarget:contracts*perContractReward,
    grossRewardRisk:targetPoints/stopPoints,netRewardRisk:perContractReward/perContractRisk,
    limitingFactor:riskContracts>spec.cap?'Contract cap':drawdownRoom<riskBudget?'Remaining trailing room':'Planned risk budget'};
}
