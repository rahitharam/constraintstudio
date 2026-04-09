/**
 * Serializable result for Quote Agent LWC / Aura.
 */
public class QuoteAgentApplyResult {
  @AuraEnabled
  public Boolean success { get; set; }
  @AuraEnabled
  public String message { get; set; }
  @AuraEnabled
  public List<String> actions { get; set; }
  /** When true, LWC should run the Quote quick action configured as the configurator opener. */
  @AuraEnabled
  public Boolean launchConfigurator { get; set; }

  public QuoteAgentApplyResult() {
    this.actions = new List<String>();
    this.launchConfigurator = false;
  }
}
