// Synthetic mechanics fixtures, not historical market performance.
export function demoBars() {
  const bars=[];
  for(let i=0;i<55;i++) {
    const time=new Date(Date.UTC(2026,10,2,14,30+i)).toISOString();
    let open=i<16?5:5.20+(i-16)*.025,close=open+(i===15?.22:.01);
    if(i===16)open=5.23;
    const b={symbol:'SYNTH',time,timeframeMinutes:1,assetClass:'stock',open,high:Math.max(open,close)+.03,
      low:Math.min(open,close)-.03,close,volume:100000,pointValue:1,quantityStep:1,tickSize:.01,shortable:true,observations:{}};
    const f={direction:1,marketAligned:true,tapeAligned:true,keyLevelHeld:true,earlyWeakDrop:true,demandHeld:true,buyingTapeStrong:true,
      trendAligned:true,volumeConfirmed:true,pullbackOrBreak:true,levelConfirmed:true,higherTimeframeRoom:true,
      flagConfirmed:true,vwapReclaimed:true,supportConfirmed:true,squeezeConfirmed:true,gapPresent:true,gapFillConfirmed:true,
      lineValid:true,lineBreakConfirmed:true,keyLevel:true,abnormalVolume:true,absorptionConfirmed:true,priceConfirmed:true,
      catalystOrRunner:true,dailyAboveMAs:true,overheadClear:true,tapeConfirmed:true,firstBarSmall:true,
      initialSelloff:true,reversalConfirmed:true,maCurlConfirmed:true,pattern1234Confirmed:true,microRestConfirmed:true,extremeVolume:true,
      gapPercent:7,floatShares:5e6,pullbackNumber:1,breakout:5.10,premarketHigh:5.10,pivot:5.10,roundLevel:5,point2:5.1,
      stop:4.90,target:5.60,priorClose:5.60,delta:100,priceLevels:10,volumeTopThird:.8,volumeBottomThird:.1,
      buyImbalanceRatio:5,sellImbalanceRatio:5,buyImbalancePrice:5.1,sellImbalancePrice:5};
    // Set observations for all applicable IDs in the caller, using this fixture payload.
    b.demoFeatures=f;bars.push(b);
  }
  for(let i=0;i<48;i++) {
    const base=i<22?100+i:i<32?122-(i-22)*2:102+(i-32)*1.5;
    bars.push({symbol:'CRYPTO_SYNTH',time:new Date(Date.UTC(2027,0,i+1)).toISOString(),timeframeMinutes:1440,
      assetClass:'crypto',open:base,high:base+1,low:base-1,close:base+.3,volume:1000,
      pointValue:1,quantityStep:.001,tickSize:.01,shortable:true});
  }
  return bars;
}
export function makeDemo(agents) {
  return demoBars().map(b=>{
    if(b.demoFeatures) {
      const asOf=new Date(Date.parse(b.time)+60000).toISOString();
      for(const a of agents)if(a.timeframeMinutes===1)b.observations[a.id]={asOf,features:{...b.demoFeatures}};
      delete b.demoFeatures;
    }
    return b;
  });
}
