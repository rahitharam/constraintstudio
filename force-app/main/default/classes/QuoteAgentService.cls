/**
 * Parses natural-language (or JSON) instructions and updates Quote / QuoteLineItem fields.
 * Designed for standard Quote + QuoteLineItem (not SBQQ__QuoteLine__c).
 */
public with sharing class QuoteAgentService {
  private class LineRow {
    Id id;
    Decimal quantity;
    String productName;
    String productCode;
  }

  public static QuoteAgentApplyResult applyInstructions(Id quoteId, String instructions) {
    QuoteAgentApplyResult out = new QuoteAgentApplyResult();
    if (quoteId == null) {
      out.success = false;
      out.message = 'Missing quote Id.';
      return out;
    }
    if (String.isBlank(instructions)) {
      out.success = false;
      out.message = 'Instructions are empty.';
      return out;
    }

    if (!Schema.sObjectType.Quote.isAccessible()) {
      out.success = false;
      out.message = 'You do not have access to quotes.';
      return out;
    }
    if (!Schema.sObjectType.QuoteLineItem.isAccessible() || !Schema.sObjectType.QuoteLineItem.isUpdateable()) {
      out.success = false;
      out.message = 'You do not have access to update quote lines.';
      return out;
    }

    List<Quote> quotes = [
      SELECT Id, Name, Status, Description
      FROM Quote
      WHERE Id = :quoteId
      WITH SECURITY_ENFORCED
      LIMIT 1
    ];
    if (quotes.isEmpty()) {
      out.success = false;
      out.message = 'Quote was not found.';
      return out;
    }
    Quote q = quotes[0];

    List<QuoteLineItem> qlis = [
      SELECT Id, Quantity, LineNumber, Product2.Name, Product2.ProductCode
      FROM QuoteLineItem
      WHERE QuoteId = :quoteId
      WITH SECURITY_ENFORCED
      ORDER BY LineNumber NULLS LAST, CreatedDate
    ];

    List<LineRow> rows = new List<LineRow>();
    for (QuoteLineItem li : qlis) {
      LineRow r = new LineRow();
      r.id = li.Id;
      r.quantity = li.Quantity != null ? li.Quantity : 0;
      r.productName = li.Product2 != null ? li.Product2.Name : '';
      r.productCode = li.Product2 != null ? li.Product2.ProductCode : '';
      rows.add(r);
    }

    String text = instructions.trim();

    try {
      if (text.startsWith('{')) {
        applyJsonPayload(q, rows, text, out);
      } else {
        String contextJson = buildQuoteContextJson(q, rows);
        Map<String, Object> llmResult = QuoteAgentLlmService.generateQuoteEditJson(
          text,
          contextJson
        );
        String llmJson = (String) llmResult.get('json');
        Boolean appliedFromLlm = false;
        if (String.isNotBlank(llmJson)) {
          try {
            QuoteAgentApplyResult llmOut = new QuoteAgentApplyResult();
            applyJsonPayload(q, rows, llmJson, llmOut);
            if (llmOut.success) {
              out.success = llmOut.success;
              out.message = llmOut.message;
              out.actions = llmOut.actions.clone();
              out.launchConfigurator = llmOut.launchConfigurator == true;
              out.actions.add(
                0,
                'Einstein (template Quote_Agent_Apply) interpreted your request.'
              );
              appliedFromLlm = true;
            }
          } catch (Exception jsonEx) {
            llmResult.put(
              'error',
              'Invalid JSON from Einstein: ' + jsonEx.getMessage()
            );
          }
        }
        if (!appliedFromLlm) {
          applyHeuristic(q, rows, text, out);
          String llmErr = (String) llmResult.get('error');
          if (String.isNotBlank(llmErr)) {
            out.actions.add('Einstein: ' + llmErr);
          }
        }
      }
    } catch (Exception e) {
      out.success = false;
      out.message = 'Could not apply instructions: ' + e.getMessage();
    }

    if (!text.startsWith('{') && detectConfiguratorIntent(text)) {
      out.launchConfigurator = true;
      if (out.success != true) {
        out.success = true;
        out.message = 'Configurator launch requested.';
      }
    }

    return out;
  }

  /** True when the user asks to open the Advanced / product configurator UI. */
  private static Boolean detectConfiguratorIntent(String raw) {
    if (String.isBlank(raw)) {
      return false;
    }
    String t = raw.trim();
    if (Pattern.compile('(?i)\\b(open|launch|start|show|bring\\s+up|display)\\s+(the\\s+)?(advanced\\s+)?configurator\\b')
      .matcher(t)
      .find()) {
      return true;
    }
    if (Pattern.compile('(?i)\\bconfigurator\\b').matcher(t).find() &&
      Pattern.compile('(?i)\\b(open|launch|start|show)\\b').matcher(t).find()) {
      return true;
    }
    if (Pattern.compile('(?i)\\b(open|launch|start)\\s+(the\\s+)?(product\\s+)?configuration\\b')
      .matcher(t)
      .find()) {
      return true;
    }
    if (Pattern.compile('(?i)\\bconfigure\\s+(this\\s+)?(quote|products?)\\b').matcher(t).find()) {
      return true;
    }
    return false;
  }

  private static void parseLaunchConfiguratorFromJson(
    Map<String, Object> root,
    QuoteAgentApplyResult out
  ) {
    if (root.containsKey('launchConfigurator')) {
      Object v = root.get('launchConfigurator');
      if (v instanceof Boolean && (Boolean) v) {
        out.launchConfigurator = true;
      } else if ('true'.equalsIgnoreCase(String.valueOf(v))) {
        out.launchConfigurator = true;
      }
    }
    if (root.containsKey('uiActions')) {
      Object ua = root.get('uiActions');
      if (ua instanceof List<Object>) {
        for (Object o : (List<Object>) ua) {
          String s = String.valueOf(o);
          if ('launch_configurator'.equalsIgnoreCase(s) ||
            'configurator'.equalsIgnoreCase(s) ||
            'open_configurator'.equalsIgnoreCase(s)) {
            out.launchConfigurator = true;
          }
        }
      }
    }
  }

  private static String buildQuoteContextJson(Quote q, List<LineRow> rows) {
    Map<String, Object> ctx = new Map<String, Object>();
    ctx.put('quoteId', q.Id);
    ctx.put('quoteName', q.Name);
    ctx.put('status', q.Status);
    ctx.put('description', q.Description);
    List<Map<String, Object>> lineMaps = new List<Map<String, Object>>();
    for (LineRow r : rows) {
      Map<String, Object> line = new Map<String, Object>();
      line.put('lineItemId', r.id);
      line.put('productName', r.productName);
      line.put('productCode', r.productCode);
      line.put('quantity', r.quantity);
      lineMaps.add(line);
    }
    ctx.put('lines', lineMaps);
    return JSON.serialize(ctx);
  }

  private static void applyJsonPayload(
    Quote q,
    List<LineRow> rows,
    String jsonText,
    QuoteAgentApplyResult out
  ) {
    Object rootObj = JSON.deserializeUntyped(jsonText);
    if (!(rootObj instanceof Map<String, Object>)) {
      throw new IllegalArgumentException('JSON must be an object.');
    }
    Map<String, Object> root = (Map<String, Object>) rootObj;

    parseLaunchConfiguratorFromJson(root, out);

    Boolean did = false;

    if (root.containsKey('lineUpdates')) {
      Object lu = root.get('lineUpdates');
      if (lu instanceof List<Object>) {
        for (Object o : (List<Object>) lu) {
          if (!(o instanceof Map<String, Object>))
            continue;
          Map<String, Object> m = (Map<String, Object>) o;
          String name = stringVal(m.get('productName'));
          String code = stringVal(m.get('productCode'));
          Decimal qty = decimalVal(m.get('quantity'));
          if (qty == null)
            continue;
          LineRow match = resolveLine(rows, name, code);
          if (match == null) {
            out.actions.add('No line matched for product "' + name + '" / code "' + code + '".');
            continue;
          }
          updateLineQuantity(match.id, qty, out, rows);
          did = true;
        }
      }
    }

    if (root.containsKey('quoteFields')) {
      Object qf = root.get('quoteFields');
      if (qf instanceof Map<String, Object>) {
        Map<String, Object> fm = (Map<String, Object>) qf;
        Quote toUpd = new Quote(Id = q.Id);
        if (fm.containsKey('Status')) {
          toUpd.Status = String.valueOf(fm.get('Status'));
        }
        if (fm.containsKey('Name')) {
          toUpd.Name = String.valueOf(fm.get('Name'));
        }
        if (fm.containsKey('Description')) {
          toUpd.Description = String.valueOf(fm.get('Description'));
        }
        if (toUpd.Status != null || toUpd.Name != null || toUpd.Description != null) {
          SObjectAccessDecision accessDecision = Security.stripInaccessible(
            AccessType.UPDATABLE,
            new List<SObject>{ toUpd }
          );
          List<SObject> safe = accessDecision.getRecords();
          if (!safe.isEmpty()) {
            update safe;
            did = true;
            out.actions.add('Updated quote header fields.');
          }
        }
      }
    }

    Boolean wantLaunch = out.launchConfigurator == true;

    if (!did && !wantLaunch) {
      out.success = false;
      out.message = 'JSON did not contain applicable lineUpdates, quoteFields, or configurator launch.';
    } else {
      out.success = true;
      if (did && wantLaunch) {
        out.message = 'Updates applied; configurator launch requested.';
      } else if (did) {
        out.message = 'Updates applied.';
      } else {
        out.message = 'Configurator launch requested.';
      }
      if (wantLaunch) {
        out.actions.add('Advanced Configurator launch requested.');
      }
    }
  }

  private static void applyHeuristic(
    Quote q,
    List<LineRow> rows,
    String text,
    QuoteAgentApplyResult out
  ) {
    String t = text;
    Boolean didAnything = false;

    // --- Quantity: explicit "to N" patterns (product hint between keywords) ---
    List<PatternHolder> qtyPatterns = new List<PatternHolder>{
      new PatternHolder(
        '(?i)quantity\\s+of\\s+(.+?)\\s+to\\s+([\\d.]+)'
      ),
      new PatternHolder('(?i)qty\\s+of\\s+(.+?)\\s+to\\s+([\\d.]+)'),
      new PatternHolder(
        '(?i)set\\s+quantity\\s+of\\s+(.+?)\\s+to\\s+([\\d.]+)'
      ),
      new PatternHolder(
        '(?i)set\\s+(.+?)\\s+quantity\\s+to\\s+([\\d.]+)'
      ),
      new PatternHolder(
        '(?i)change\\s+(?:the\\s+)?quantity\\s+of\\s+(.+?)\\s+to\\s+([\\d.]+)'
      ),
      new PatternHolder(
        '(?i)change\\s+(.+?)\\s+quantity\\s+to\\s+([\\d.]+)'
      ),
      new PatternHolder('(?i)update\\s+(.+?)\\s+quantity\\s+to\\s+([\\d.]+)')
    };

    for (PatternHolder ph : qtyPatterns) {
      Matcher m = ph.p.matcher(t);
      while (m.find()) {
        String productHint = cleanHint(m.group(1));
        Decimal qty = Decimal.valueOf(m.group(2));
        LineRow line = resolveLine(rows, productHint, null);
        if (line != null) {
          updateLineQuantity(line.id, qty, out, rows);
          didAnything = true;
        } else {
          out.actions.add('No line matched for: "' + productHint + '".');
        }
      }
    }

    // --- Relative: increase / decrease by ---
    List<PatternHolder> relPatterns = new List<PatternHolder>{
      new PatternHolder(
        '(?i)increase\\s+(?:the\\s+)?quantity\\s+of\\s+(.+?)\\s+by\\s+([\\d.]+)'
      ),
      new PatternHolder(
        '(?i)decrease\\s+(?:the\\s+)?quantity\\s+of\\s+(.+?)\\s+by\\s+([\\d.]+)'
      ),
      new PatternHolder(
        '(?i)add\\s+([\\d.]+)\\s+to\\s+(?:the\\s+)?quantity\\s+of\\s+(.+)'
      ),
      new PatternHolder(
        '(?i)subtract\\s+([\\d.]+)\\s+from\\s+(?:the\\s+)?quantity\\s+of\\s+(.+)'
      )
    };

    Matcher incMatcher = relPatterns[0].p.matcher(t);
    while (incMatcher.find()) {
      String productHint = cleanHint(incMatcher.group(1));
      Decimal delta = Decimal.valueOf(incMatcher.group(2));
      applyDelta(rows, productHint, delta, out);
      didAnything = true;
    }
    Matcher decMatcher = relPatterns[1].p.matcher(t);
    while (decMatcher.find()) {
      String productHint = cleanHint(decMatcher.group(1));
      Decimal delta = Decimal.valueOf(decMatcher.group(2));
      applyDelta(rows, productHint, 0 - delta, out);
      didAnything = true;
    }
    Matcher addMatcher = relPatterns[2].p.matcher(t);
    while (addMatcher.find()) {
      Decimal delta = Decimal.valueOf(addMatcher.group(1));
      String productHint = cleanHint(addMatcher.group(2));
      applyDelta(rows, productHint, delta, out);
      didAnything = true;
    }
    Matcher subMatcher = relPatterns[3].p.matcher(t);
    while (subMatcher.find()) {
      Decimal delta = Decimal.valueOf(subMatcher.group(1));
      String productHint = cleanHint(subMatcher.group(2));
      applyDelta(rows, productHint, 0 - delta, out);
      didAnything = true;
    }

    // --- Multipliers: double, triple, half ---
    Matcher dbl = Pattern.compile(
        '(?i)(?:double|2\\s*x)\\s+(?:the\\s+)?quantity\\s+of\\s+(.+?)(?:[.!?,]|$)'
      )
      .matcher(t);
    while (dbl.find()) {
      String productHint = cleanHint(dbl.group(1));
      LineRow line = resolveLine(rows, productHint, null);
      if (line != null) {
        updateLineQuantity(line.id, line.quantity * 2, out, rows);
        didAnything = true;
      } else {
        out.actions.add('No line matched for: "' + productHint + '".');
      }
    }
    Matcher trp = Pattern.compile(
        '(?i)triple\\s+(?:the\\s+)?quantity\\s+of\\s+(.+?)(?:[.!?,]|$)'
      )
      .matcher(t);
    while (trp.find()) {
      String productHint = cleanHint(trp.group(1));
      LineRow line = resolveLine(rows, productHint, null);
      if (line != null) {
        updateLineQuantity(line.id, line.quantity * 3, out, rows);
        didAnything = true;
      } else {
        out.actions.add('No line matched for: "' + productHint + '".');
      }
    }
    Matcher hlf = Pattern.compile(
        '(?i)half\\s+(?:the\\s+)?quantity\\s+of\\s+(.+?)(?:[.!?,]|$)'
      )
      .matcher(t);
    while (hlf.find()) {
      String productHint = cleanHint(hlf.group(1));
      LineRow line = resolveLine(rows, productHint, null);
      if (line != null) {
        updateLineQuantity(line.id, line.quantity / 2, out, rows);
        didAnything = true;
      } else {
        out.actions.add('No line matched for: "' + productHint + '".');
      }
    }

    // --- Quote Status (allowlist) ---
    Matcher st = Pattern.compile(
        '(?i)(?:set\\s+)?(?:quote\\s+)?status\\s+to\\s+["\']?([^"\'\\n.]+)["\']?'
      )
      .matcher(t);
    if (st.find()) {
      String newStatus = st.group(1).trim();
      if (Schema.sObjectType.Quote.fields.Status.isUpdateable()) {
        Quote qu = new Quote(Id = q.Id, Status = newStatus);
        SObjectAccessDecision accessDecision = Security.stripInaccessible(
          AccessType.UPDATABLE,
          new List<SObject>{ qu }
        );
        update accessDecision.getRecords();
        out.actions.add('Quote Status set to "' + newStatus + '".');
        didAnything = true;
      }
    }

    if (detectConfiguratorIntent(t)) {
      out.launchConfigurator = true;
    }

    if (!didAnything && out.launchConfigurator != true) {
      out.success = false;
      out.message = buildNoMatchMessage(rows);
    } else {
      out.success = true;
      if (didAnything && out.launchConfigurator == true) {
        out.message = 'Quote updated; configurator launch requested.';
      } else if (didAnything) {
        out.message = 'Quote updated from your instructions.';
      } else {
        out.message = 'Configurator launch requested.';
      }
      if (out.launchConfigurator == true) {
        out.actions.add('Advanced Configurator launch requested.');
      }
    }
  }

  private class PatternHolder {
    Pattern p;
    PatternHolder(String s) {
      this.p = Pattern.compile(s);
    }
  }

  private static String cleanHint(String raw) {
    if (raw == null)
      return '';
    String s = raw.trim()
      .replaceAll('^["\'`]+', '')
      .replaceAll('["\'`]+$', '')
      .trim();
    s = s.replaceAll('(?i)\\b(the|a|an)\\s+', ' ').trim();
    return s;
  }

  private static LineRow resolveLine(List<LineRow> rows, String nameHint, String codeHint) {
    if (rows.isEmpty())
      return null;
    String nh = nameHint != null ? nameHint.trim().toLowerCase() : '';
    String ch = codeHint != null ? codeHint.trim().toLowerCase() : '';

    if (String.isNotBlank(ch)) {
      for (LineRow r : rows) {
        if (String.isNotBlank(r.productCode) && r.productCode.toLowerCase().equals(ch))
          return r;
      }
      for (LineRow r : rows) {
        if (String.isNotBlank(r.productCode) &&
          r.productCode.toLowerCase().contains(ch))
          return r;
      }
    }

    if (String.isBlank(nh))
      return null;

    String trimmedName = nameHint.trim();
    for (LineRow r : rows) {
      if (String.isNotBlank(r.productName) && r.productName.equalsIgnoreCase(trimmedName))
        return r;
    }
    for (LineRow r : rows) {
      if (String.isNotBlank(r.productName) &&
        r.productName.toLowerCase().contains(nh))
        return r;
    }
    for (LineRow r : rows) {
      if (String.isNotBlank(r.productName) &&
        nh.contains(r.productName.toLowerCase()))
        return r;
    }
    return null;
  }

  private static void applyDelta(
    List<LineRow> rows,
    String productHint,
    Decimal delta,
    QuoteAgentApplyResult out
  ) {
    LineRow line = resolveLine(rows, productHint, null);
    if (line == null) {
      out.actions.add('No line matched for: "' + productHint + '".');
      return;
    }
    Decimal nq = line.quantity + delta;
    if (nq < 0)
      nq = 0;
    updateLineQuantity(line.id, nq, out, rows);
  }

  private static void updateLineQuantity(
    Id lineId,
    Decimal newQty,
    QuoteAgentApplyResult out,
    List<LineRow> rows
  ) {
    QuoteLineItem upd = new QuoteLineItem(Id = lineId, Quantity = newQty);
    SObjectAccessDecision accessDecision = Security.stripInaccessible(
      AccessType.UPDATABLE,
      new List<SObject>{ upd }
    );
    List<SObject> safe = accessDecision.getRecords();
    if (safe.isEmpty()) {
      out.actions.add('Could not update line ' + lineId + ' (field access).');
      return;
    }
    update safe;
    out.actions.add('Set quantity to ' + newQty + ' for a line.');
    if (rows != null) {
      refreshRowQty(rows, lineId, newQty);
    }
  }

  private static void refreshRowQty(List<LineRow> rows, Id lineId, Decimal newQty) {
    if (rows == null)
      return;
    for (LineRow r : rows) {
      if (r.id == lineId) {
        r.quantity = newQty;
        break;
      }
    }
  }

  private static String buildNoMatchMessage(List<LineRow> rows) {
    if (rows.isEmpty()) {
      return 'This quote has no line items. Add products first, then try instructions like: Set quantity of Product Name to 5.';
    }
    List<String> names = new List<String>();
    for (LineRow r : rows) {
      if (String.isNotBlank(r.productName))
        names.add(r.productName);
    }
    return 'Could not interpret instructions. Try phrasing like: "Set quantity of ' +
      (names.isEmpty() ? 'Product Name' : names[0]) +
      ' to 5". Available products on this quote: ' +
      String.join(names, ', ');
  }

  private static String stringVal(Object o) {
    return o == null ? null : String.valueOf(o).trim();
  }

  private static Decimal decimalVal(Object o) {
    if (o == null)
      return null;
    if (o instanceof Decimal)
      return (Decimal) o;
    if (o instanceof Integer)
      return Decimal.valueOf((Integer) o);
    if (o instanceof Long)
      return Decimal.valueOf((Long) o);
    if (o instanceof Double)
      return Decimal.valueOf((Double) o);
    try {
      return Decimal.valueOf(String.valueOf(o));
    } catch (Exception e) {
      return null;
    }
  }
}
