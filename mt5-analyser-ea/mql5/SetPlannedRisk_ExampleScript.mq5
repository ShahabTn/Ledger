//+------------------------------------------------------------------+
//| SetPlannedRisk_ExampleScript.mq5                                  |
//|                                                                    |
//| Optional convenience: run this once (double-click in Navigator,   |
//| or drag onto the chart) right before opening the first leg of a   |
//| campaign, to record that campaign's planned risk in USD. If you   |
//| skip this, the EA just uses InpDefaultPlannedRiskUSD instead.     |
//+------------------------------------------------------------------+
#property script_show_inputs

input double RiskForNextCampaignUSD = 100.0;

void OnStart()
{
   GlobalVariableSet("Analyser_PlannedRiskUSD", RiskForNextCampaignUSD);
   Print("Analyser: planned risk for the next campaign set to $", RiskForNextCampaignUSD);
}
