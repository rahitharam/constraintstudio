/**
 * @description CML Generator V2 — Import-First design.
 * @see EXPRESSION_PATTERN for aggregate/proxy function detection in defaults.
 *
 * Flow:
 *   1. Collect all Product2 IDs from snippets
 *   2. Bulk fetch product hierarchies (3 queries, no SOQL in loops)
 *   3. Build full CML structure from hierarchy (matching Visual Builder format)
 *   4. Inject snippet constraints/annotations into the relevant types
 *   5. Generate CML string
 *   6. Deploy (BLOB + ExpressionSetConstraintObj + Activate)
 *
 * CML Format (matches Visual Builder pcmGenerator.js):
 *   - Type names: PascalCase product name (e.g., LaptopProBundle)
 *   - Relations: lowercase child type name (e.g., relation mouse : Mouse[0..1])
 *   - Defaults: `default TypeName(qty);` inside relation body
 *   - Inheritance: all types inherit from LineItem (declared as empty base type)
 */
public with sharing class CMLGeneratorV2 {
  private static final String ALLOWED_EXPRESSION_SET = 'PCM_All';
  private static final String API_VERSION = 'v65.0';
  private static final Pattern EXPRESSION_PATTERN = Pattern.compile(
    '^(parent|sum|min|max|cardinality)\\s*\\(|^this\\.'
  );
  private static String cachedSessionId;

  // ==================== DATA STRUCTURES ====================

  public class CMLType {
    public String name;
    public String parentTypeName; // e.g., classification name, or null for no inheritance
    public Id referenceObjectId;
    public String rawName; // Original name before PascalCase (for relation name derivation)
    public Boolean isVirtual = false;
    public Map<String, Object> properties; // annotation properties
    public List<CMLAttr> attributes;
    public List<CMLRel> relations;
    public List<String> constraints; // raw CML constraint lines from snippets

    public CMLType() {
      this.properties = new Map<String, Object>();
      this.attributes = new List<CMLAttr>();
      this.relations = new List<CMLRel>();
      this.constraints = new List<String>();
    }
  }

  public class CMLAttr {
    public String name; // DeveloperName
    public String dataType; // 'string', 'decimal(2)', 'boolean', 'date'
    public List<String> domainValues; // picklist values
    public Map<String, Object> properties; // defaultValue, configurable, etc.
    public Boolean isUserVariable = false; // F-01: true for user-created variables
    public Boolean hasUserAnnotation = false; // F-01: true when user explicitly annotated this attr
    public String defaultValue; // F-01: single default value for inline rendering (e.g., = "Sharath")

    public CMLAttr() {
      this.domainValues = new List<String>();
      this.properties = new Map<String, Object>();
    }
  }

  public class CMLRel {
    public String name; // lowercase child type name
    public String targetTypeName; // PascalCase child type name
    public Integer minCardinality;
    public Integer maxCardinality;
    public List<CMLDefaultComponent> defaultComponents;
    public List<CMLRelBodyVar> bodyVariables;
    public Id prcId; // for ExpressionSetConstraintObj
    public Map<String, Object> properties; // annotation properties
    // Classification polymorphic relation fields
    public Id pcgId; // ProductComponentGroup Id for qualified relations
    public Boolean isQualifiedClassificationRelation = false;
    public Id classificationId; // Common BasedOnId when qualified
    public List<String> orderList; // order() directive for polymorphic relations

    public CMLRel() {
      this.defaultComponents = new List<CMLDefaultComponent>();
      this.bodyVariables = new List<CMLRelBodyVar>();
      this.properties = new Map<String, Object>();
    }
  }

  public class CMLRelBodyVar {
    public String name;
    public String expression;
    public Map<String, Object> properties;

    public CMLRelBodyVar() {
      this.properties = new Map<String, Object>();
    }
  }

  public class CMLDefaultComponent {
    public String typeName;
    public Decimal quantity;
  }

  public class CMLGeneratorException extends Exception {
  }

  private static String ensureUniqueName(
    String baseName,
    Set<String> usedNames
  ) {
    String name = baseName;
    Integer idx = 1;
    while (usedNames.contains(name)) {
      name = baseName + idx;
      idx++;
    }
    usedNames.add(name);
    return name;
  }

  // ==================== MAIN EXECUTION ====================

  /**
   * Deactivates the model if currently active, then runs the full execute() flow.
   * All callouts (deactivate, blob update, activate) happen before any DML.
   */
  public static String executeWithDeactivate() {
    try {
      // Cache session ID once before any callout
      getSessionId();

      // Deactivate if currently active
      List<ExpressionSet> esList = [
        SELECT Id
        FROM ExpressionSet
        WHERE ApiName = :ALLOWED_EXPRESSION_SET
        LIMIT 1
      ];
      if (!esList.isEmpty()) {
        List<ExpressionSetVersion> versions = [
          SELECT Id, IsActive
          FROM ExpressionSetVersion
          WHERE ExpressionSetId = :esList[0].Id
          ORDER BY VersionNumber DESC
          LIMIT 1
        ];
        if (!versions.isEmpty() && versions[0].IsActive) {
          System.debug(
            '[executeWithDeactivate] Currently active — deactivating first...'
          );
          String url =
            URL.getOrgDomainUrl().toExternalForm() +
            '/services/data/' +
            API_VERSION +
            '/industries/constraints/' +
            esList[0].Id +
            '/versions/' +
            versions[0].Id;
          HttpRequest req = new HttpRequest();
          req.setEndpoint(url);
          req.setMethod('PATCH');
          req.setTimeout(120000);
          req.setHeader('Authorization', 'Bearer ' + cachedSessionId);
          req.setHeader('Content-Type', 'application/json');
          req.setBody('{"status":"Inactive"}');
          HttpResponse res = new Http().send(req);
          System.debug(
            '[executeWithDeactivate] Deactivate: ' +
              res.getStatusCode() +
              ' ' +
              res.getBody()
          );
          if (res.getStatusCode() < 200 || res.getStatusCode() >= 300) {
            throw new CMLGeneratorException(
              'Deactivation failed: ' + res.getBody()
            );
          }
        }
      }

      return execute();
    } catch (CMLGeneratorException e) {
      throw e;
    } catch (Exception e) {
      throw new CMLGeneratorException(
        'executeWithDeactivate failed: ' + e.getMessage()
      );
    }
  }

  public static String execute() {
    try {
      System.debug('=== CML Generator V2 Started ===');

      // Phase 0: Find ExpressionSet
      ExpressionSetDefinitionVersion esdv = findPCMAllExpressionSet();
      Id expressionSetId = getExpressionSetId();

      // Phase 1: Collect all product IDs from snippets
      Map<String, List<CMLSnippet__c>> snippetsByProduct = collectSnippets();
      Set<Id> allProduct2Ids = new Set<Id>();
      for (String key : snippetsByProduct.keySet()) {
        for (CMLSnippet__c s : snippetsByProduct.get(key)) {
          if (s.ParentProduct2__c != null)
            allProduct2Ids.add(s.ParentProduct2__c);
        }
      }
      System.debug('Found snippets for ' + allProduct2Ids.size() + ' products');

      // Phase 2: Bulk fetch product hierarchies (also collects PCG name map)
      Map<Id, String> pcgNameMap = new Map<Id, String>();
      Map<Id, CMLType> typeMap = bulkFetchAndBuildHierarchy(
        allProduct2Ids,
        pcgNameMap
      );
      System.debug('Built hierarchy with ' + typeMap.size() + ' types');

      // Phase 3: Inject snippet constraints and annotations (with ID→name translation)
      injectSnippets(typeMap, snippetsByProduct, pcgNameMap);

      // Phase 4: Prune types that have no snippets and aren't referenced
      pruneUnusedTypes(typeMap);
      System.debug('After pruning: ' + typeMap.size() + ' types');

      // Phase 5: Generate CML string
      String cmlContent = generateCML(typeMap);
      System.debug(
        'Generated CML (' + cmlContent.length() + ' chars):\n' + cmlContent
      );

      // Phase 6: Deploy — callouts first (blob update + activate), then DML (associations)
      // Salesforce does not allow callouts after DML in the same transaction.
      getSessionId(); // cache session ID before any callout/DML
      updateBlob(esdv, cmlContent);
      activateCML(expressionSetId, esdv.Id);

      // Phase 7: Update associations (DML — must come after all callouts)
      deleteExpressionSetConstraintObjs(expressionSetId);
      createExpressionSetConstraintObjs(expressionSetId, typeMap);

      System.debug('=== CML Generator V2 Completed ===');
      Integer ruleCount = 0;
      for (CMLType t : typeMap.values()) {
        ruleCount += t.constraints.size();
      }
      return ruleCount + ' rules published.';
    } catch (Exception e) {
      System.debug(
        LoggingLevel.ERROR,
        'CML Generator V2 Error: ' + e.getMessage()
      );
      System.debug(LoggingLevel.ERROR, 'Stack: ' + e.getStackTraceString());
      throw new CMLGeneratorException('Failed: ' + e.getMessage());
    }
  }

  /**
   * @description Runs phases 1-5 of the CML generation pipeline (collect, build,
   * inject, prune, generate) WITHOUT deploying. Returns the complete CML string
   * for read-only visualization/preview purposes.
   * @return The generated CML string
   */
  public static String preview() {
    try {
      // Phase 1: Collect all product IDs from snippets
      Map<String, List<CMLSnippet__c>> snippetsByProduct = collectSnippets();
      Set<Id> allProduct2Ids = new Set<Id>();
      for (String key : snippetsByProduct.keySet()) {
        for (CMLSnippet__c s : snippetsByProduct.get(key)) {
          if (s.ParentProduct2__c != null)
            allProduct2Ids.add(s.ParentProduct2__c);
        }
      }

      // Phase 2: Bulk fetch product hierarchies
      Map<Id, String> pcgNameMap = new Map<Id, String>();
      Map<Id, CMLType> typeMap = bulkFetchAndBuildHierarchy(
        allProduct2Ids,
        pcgNameMap
      );

      // Phase 3: Inject snippet constraints and annotations
      injectSnippets(typeMap, snippetsByProduct, pcgNameMap);

      // Phase 4: Prune unused types
      pruneUnusedTypes(typeMap);

      // Phase 5: Generate CML string
      String cmlContent = generateCML(typeMap);
      return cmlContent;
    } catch (Exception e) {
      throw new CMLGeneratorException('Preview failed: ' + e.getMessage());
    }
  }

  // ==================== PHASE 1: COLLECT SNIPPETS ====================

  // Store global property lines collected during snippet collection
  private static List<String> globalPropertyLines = new List<String>();
  // Store external variable declarations (global scope)
  private static List<String> externVariableLines = new List<String>();
  // Store global constant definitions (define NAME VALUE)
  private static List<String> globalConstantLines = new List<String>();

  private static Map<String, List<CMLSnippet__c>> collectSnippets() {
    Map<String, List<CMLSnippet__c>> result = new Map<String, List<CMLSnippet__c>>();
    globalPropertyLines = new List<String>();
    externVariableLines = new List<String>();
    globalConstantLines = new List<String>();

    List<CMLSnippet__c> allSnippets = [
      SELECT
        Id,
        CML__c,
        Type__c,
        Object__c,
        Label__c,
        ParentProduct2__c,
        ParentProductClassification__c,
        ParentProductClassificationAttr__c,
        ParentProductClassificationAttr__r.ProductClassificationId,
        ParentProductClassificationAttr__r.AttributeDefinitionId,
        ParentProductClassificationAttr__r.AttributeDefinition.DeveloperName,
        ParentProductComponentGroup__c
      FROM CMLSnippet__c
    ];

    // Collect global snippets separately — deduplicate lines across products
    Set<String> seenGlobalLines = new Set<String>();

    for (CMLSnippet__c s : allSnippets) {
      // Handle global property snippets
      if (s.Type__c == 'global' && String.isNotBlank(s.CML__c)) {
        for (String line : s.CML__c.split('\n')) {
          String trimmed = line.trim();
          if (
            String.isNotBlank(trimmed) && !seenGlobalLines.contains(trimmed)
          ) {
            seenGlobalLines.add(trimmed);
            globalPropertyLines.add(trimmed);
          }
        }
        continue;
      }

      // Handle external variable snippets (global scope, no parent)
      if (s.Type__c == 'extern_variable' && String.isNotBlank(s.CML__c)) {
        if (!isSnippetActive(s.CML__c))
          continue;
        String externDecl = stripAnnotationPrefix(s.CML__c);
        String prefix = extractAnnotationPrefix(s.CML__c);
        if (String.isNotBlank(prefix)) {
          Map<String, Object> externProps = new Map<String, Object>();
          parseAnnotationIntoProperties(prefix, externProps);
          externProps.remove('active');
          if (!externProps.isEmpty()) {
            externDecl = generateAnnotation(externProps) + '\n' + externDecl;
          }
        }
        externVariableLines.add(externDecl);
        continue;
      }

      // Handle global constant snippets (define NAME VALUE)
      if (
        s.Type__c == 'global_constant' &&
        String.isNotBlank(s.CML__c) &&
        String.isNotBlank(s.Label__c)
      ) {
        globalConstantLines.add('define ' + s.Label__c + ' ' + s.CML__c);
        continue;
      }

      String key;
      if (s.ParentProduct2__c != null) {
        key = 'P2:' + s.ParentProduct2__c;
      } else if (s.ParentProductClassification__c != null) {
        key = 'PC:' + s.ParentProductClassification__c;
      } else if (s.ParentProductClassificationAttr__c != null) {
        key =
          'PCA:' + s.ParentProductClassificationAttr__r.ProductClassificationId;
      } else {
        continue;
      }

      if (!result.containsKey(key)) {
        result.put(key, new List<CMLSnippet__c>());
      }
      result.get(key).add(s);
    }

    return result;
  }

  // ==================== PHASE 2: BULK FETCH & BUILD HIERARCHY ====================

  private static Map<Id, CMLType> bulkFetchAndBuildHierarchy(
    Set<Id> rootProduct2Ids,
    Map<Id, String> pcgNameMap
  ) {
    Map<Id, CMLType> typeMap = new Map<Id, CMLType>();
    Set<String> usedNames = new Set<String>();

    // Expand: find all products in the hierarchy (root bundles + children recursively)
    Set<Id> allProduct2Ids = new Set<Id>(rootProduct2Ids);
    Set<Id> processedBundles = new Set<Id>();
    Set<Id> bundlesToProcess = new Set<Id>(rootProduct2Ids);

    // Iteratively expand bundles (max 20 levels deep — sufficient for any real catalog;
    // cycle protection via processedBundles visited set. When ported to Core Java,
    // remove depth cap entirely and rely on visited set alone.)
    for (Integer depth = 0; depth < 20 && !bundlesToProcess.isEmpty(); depth++) {
      // Query 1: All PCGs for these bundles
      List<ProductComponentGroup> pcgs = [
        SELECT
          Id,
          Name,
          ParentProductId,
          MinBundleComponents,
          MaxBundleComponents
        FROM ProductComponentGroup
        WHERE ParentProductId IN :bundlesToProcess
        ORDER BY Name ASC
      ];

      Set<Id> pcgIds = new Set<Id>();
      for (ProductComponentGroup pcg : pcgs) {
        pcgIds.add(pcg.Id);
        pcgNameMap.put(pcg.Id, CMLNameUtils.toPascalCase(pcg.Name));
      }

      if (pcgIds.isEmpty())
        break;

      // Query 2: All PRCs for these PCGs
      List<ProductRelatedComponent> prcs = [
        SELECT
          Id,
          ProductComponentGroupId,
          ProductComponentGroup.Name,
          ProductComponentGroup.ParentProductId,
          ProductComponentGroup.MinBundleComponents,
          ProductComponentGroup.MaxBundleComponents,
          ChildProductId,
          ChildProduct.Name,
          ChildProduct.BasedOnId,
          ChildProductClassificationId,
          IsComponentRequired,
          MinQuantity,
          MaxQuantity,
          IsDefaultComponent,
          Quantity
        FROM ProductRelatedComponent
        WHERE ProductComponentGroupId IN :pcgIds
        ORDER BY ProductComponentGroup.Name, ChildProduct.Name
      ];

      // Collect child product IDs for next iteration
      Set<Id> newChildIds = new Set<Id>();
      Set<Id> classificationPrcIds = new Set<Id>();
      for (ProductRelatedComponent prc : prcs) {
        if (prc.ChildProductId != null) {
          allProduct2Ids.add(prc.ChildProductId);
          if (!processedBundles.contains(prc.ChildProductId)) {
            newChildIds.add(prc.ChildProductId);
          }
        }
        // Also collect classification IDs for bulk product fetch
        if (prc.ChildProductClassificationId != null) {
          classificationPrcIds.add(prc.ChildProductClassificationId);
        }
      }

      // Bulk-fetch products for classification PRCs (avoids SOQL in loops)
      Map<Id, List<Product2>> classProductsMap = new Map<Id, List<Product2>>();
      if (!classificationPrcIds.isEmpty()) {
        for (Product2 p : [
          SELECT Id, Name, BasedOnId, BasedOn.Name, Config_Splittable__c
          FROM Product2
          WHERE BasedOnId IN :classificationPrcIds
        ]) {
          allProduct2Ids.add(p.Id); // Include for attribute bulk fetch
          if (!classProductsMap.containsKey(p.BasedOnId)) {
            classProductsMap.put(p.BasedOnId, new List<Product2>());
          }
          classProductsMap.get(p.BasedOnId).add(p);
        }
      }

      // Bulk pre-load: fetch all products and classifications for this hierarchy level
      // in 2 queries so ensureProduct2Type/ensureClassificationType never fire per-product SOQL.
      Set<Id> levelProductIds = new Set<Id>();
      Set<Id> levelClassificationIds = new Set<Id>(classificationPrcIds);
      for (ProductComponentGroup pcg : pcgs) {
        levelProductIds.add(pcg.ParentProductId);
      }
      for (ProductRelatedComponent prc : prcs) {
        if (prc.ChildProductId != null) {
          levelProductIds.add(prc.ChildProductId);
          if (prc.ChildProduct.BasedOnId != null)
            levelClassificationIds.add(prc.ChildProduct.BasedOnId);
        }
      }
      for (List<Product2> classProds : classProductsMap.values()) {
        for (Product2 cp : classProds) {
          levelProductIds.add(cp.Id);
          if (cp.BasedOnId != null)
            levelClassificationIds.add(cp.BasedOnId);
        }
      }
      // Classifications must be created before products that inherit from them
      if (!levelClassificationIds.isEmpty()) {
        for (ProductClassification pc : [
          SELECT Id, Name
          FROM ProductClassification
          WHERE Id IN :levelClassificationIds
        ]) {
          if (!typeMap.containsKey(pc.Id))
            ensureClassificationType(pc.Id, pc.Name, typeMap, usedNames);
        }
      }
      // Pre-populate products — after this, ensureProduct2Type hits the typeMap cache, no SOQL
      if (!levelProductIds.isEmpty()) {
        for (Product2 p : [
          SELECT
            Id,
            Name,
            BasedOnId,
            BasedOn.Name,
            RecordType.DeveloperName,
            Config_Splittable__c
          FROM Product2
          WHERE Id IN :levelProductIds
        ]) {
          if (typeMap.containsKey(p.Id))
            continue;
          String typeName = ensureUniqueName(
            CMLNameUtils.toPascalCase(p.Name),
            usedNames
          );
          CMLType t = new CMLType();
          t.name = typeName;
          t.referenceObjectId = p.Id;
          t.isVirtual =
            p.RecordType != null &&
            p.RecordType.DeveloperName == 'Virtual';
          if (t.isVirtual) {
            t.properties.put('virtual', true);
          } else if (p.BasedOnId != null) {
            CMLType classT = ensureClassificationType(
              p.BasedOnId,
              p.BasedOn != null ? p.BasedOn.Name : null,
              typeMap,
              usedNames
            );
            t.parentTypeName = classT != null ? classT.name : 'LineItem';
          } else {
            t.parentTypeName = 'LineItem';
          }
          applySplitProperty(p, t);
          typeMap.put(p.Id, t);
        }
      }

      processedBundles.addAll(bundlesToProcess);
      bundlesToProcess = newChildIds; // next level

      // Build types from this level's data
      buildTypesFromHierarchy(
        pcgs,
        prcs,
        typeMap,
        usedNames,
        classProductsMap
      );
    }

    // Query 3: All attributes for all products involved (BULK)
    if (!allProduct2Ids.isEmpty()) {
      bulkFetchAttributes(allProduct2Ids, typeMap, usedNames);
    }

    // Ensure root products exist as types even if they have no PCGs
    for (Id p2Id : rootProduct2Ids) {
      ensureProduct2Type(p2Id, typeMap, usedNames);
    }

    // Query 4: Classification attributes for all classification types
    // Classification types are identified by: (1) ID starts with '11B' (ProductClassification prefix)
    // and (2) parentTypeName = 'LineItem'
    Set<Id> classificationIds = new Set<Id>();
    for (Id key : typeMap.keySet()) {
      CMLType t = typeMap.get(key);
      // Check if this is a classification type (inherits from LineItem and has classification ID)
      String keyStr = String.valueOf(key);
      if (t.parentTypeName == 'LineItem' && keyStr.startsWith('11B')) {
        classificationIds.add(key);
      }
    }
    if (!classificationIds.isEmpty()) {
      bulkFetchClassificationAttributes(classificationIds, typeMap);
    }

    return typeMap;
  }

  private static void buildTypesFromHierarchy(
    List<ProductComponentGroup> pcgs,
    List<ProductRelatedComponent> prcs,
    Map<Id, CMLType> typeMap,
    Set<String> usedNames,
    Map<Id, List<Product2>> classProductsMap
  ) {
    // Group PRCs by PCG
    Map<Id, List<ProductRelatedComponent>> prcsByPcg = new Map<Id, List<ProductRelatedComponent>>();
    for (ProductRelatedComponent prc : prcs) {
      if (!prcsByPcg.containsKey(prc.ProductComponentGroupId)) {
        prcsByPcg.put(
          prc.ProductComponentGroupId,
          new List<ProductRelatedComponent>()
        );
      }
      prcsByPcg.get(prc.ProductComponentGroupId).add(prc);
    }

    for (ProductComponentGroup pcg : pcgs) {
      Id parentProduct2Id = pcg.ParentProductId;
      List<ProductRelatedComponent> groupPrcs = prcsByPcg.get(pcg.Id);
      if (groupPrcs == null || groupPrcs.isEmpty())
        continue;

      // Ensure parent bundle type exists
      CMLType parentType = ensureProduct2Type(
        parentProduct2Id,
        typeMap,
        usedNames
      );

      // Separate product PRCs and classification PRCs
      List<ProductRelatedComponent> productPrcs = new List<ProductRelatedComponent>();
      List<ProductRelatedComponent> classPrcs = new List<ProductRelatedComponent>();
      for (ProductRelatedComponent prc : groupPrcs) {
        if (prc.ChildProductId != null) {
          productPrcs.add(prc);
        } else if (prc.ChildProductClassificationId != null) {
          classPrcs.add(prc);
        }
      }

      // Check if product PRCs qualify for classification polymorphic relation
      // Requires: MaxBundleComponents == 1 AND all products share the same BasedOnId
      Boolean qualifiesForClassification = false;
      Id commonClassificationId = null;

      if (!productPrcs.isEmpty()) {
        Integer maxBundleComp = productPrcs[0]
          .ProductComponentGroup.MaxBundleComponents;
        Boolean isSingleSelect = (maxBundleComp != null && maxBundleComp == 1);

        if (isSingleSelect) {
          Set<Id> classificationIds = new Set<Id>();
          Boolean allHaveBasedOn = true;

          for (ProductRelatedComponent prc : productPrcs) {
            if (prc.ChildProduct.BasedOnId == null) {
              allHaveBasedOn = false;
              break;
            }
            classificationIds.add(prc.ChildProduct.BasedOnId);
          }

          if (allHaveBasedOn && classificationIds.size() == 1) {
            qualifiesForClassification = true;
            commonClassificationId = new List<Id>(classificationIds)[0];
          }
        }
      }

      if (qualifiesForClassification) {
        // Create ProductClassification base type
        CMLType classType = ensureClassificationType(
          commonClassificationId,
          null,
          typeMap,
          usedNames
        );

        // Check if relation to this classification already exists on parent
        Boolean classRelExists = false;
        for (CMLRel existing : parentType.relations) {
          if (existing.targetTypeName == classType.name) {
            classRelExists = true;
            break;
          }
        }
        if (classRelExists)
          continue;

        // Create ONE relation to classification type
        // Use sanitizeCmlName (preserves underscores) to match frontend context service
        CMLRel rel = new CMLRel();
        rel.name =
          CMLNameUtils.sanitizeCmlName(classType.rawName).toLowerCase() + 's';
        rel.targetTypeName = classType.name;
        if (pcg.MinBundleComponents != null) {
          rel.minCardinality = Integer.valueOf(pcg.MinBundleComponents);
        } else {
          rel.minCardinality = 0;
        }
        rel.maxCardinality = pcg.MaxBundleComponents != null
          ? pcg.MaxBundleComponents
          : 999;
        rel.pcgId = pcg.Id;
        rel.classificationId = commonClassificationId;
        rel.isQualifiedClassificationRelation = true;

        // Build order list from PRC query order
        rel.orderList = new List<String>();
        for (ProductRelatedComponent prc : productPrcs) {
          String childTypeName = CMLNameUtils.toPascalCase(
            prc.ChildProduct.Name
          );
          rel.orderList.add(childTypeName);
        }

        parentType.relations.add(rel);

        // Still ensure all child Product2 types exist (for constraint references)
        for (ProductRelatedComponent prc : productPrcs) {
          ensureProduct2Type(prc.ChildProductId, typeMap, usedNames);
        }
      } else if (!productPrcs.isEmpty()) {
        // Non-qualified product PRCs: individual relations
        for (ProductRelatedComponent prc : productPrcs) {
          CMLType childType = ensureProduct2Type(
            prc.ChildProductId,
            typeMap,
            usedNames
          );

          Boolean relExists = false;
          for (CMLRel existing : parentType.relations) {
            if (existing.prcId == prc.Id) {
              relExists = true;
              break;
            }
          }
          if (relExists)
            continue;

          CMLRel rel = buildRelFromPrc(prc, childType);
          if (parentType.isVirtual) {
            rel.defaultComponents.clear();
            String sourceCtx = getSourceContextNodeForPcgName(
              prc.ProductComponentGroup != null
                ? prc.ProductComponentGroup.Name
                : null
            );
            if (sourceCtx != null)
              rel.properties.put('sourceContextNode', sourceCtx);
          }
          parentType.relations.add(rel);
        }
      }

      // Handle classification PRCs: ONE polymorphic relation to the classification base type.
      // Subtypes are registered in typeMap for inheritance declarations (Type Quip : Software)
      // but do NOT get individual relations. This matches the Core polymorphic pattern:
      //   relation software : Software[1];  (not: relation quip : Quip; relation office365 : Office365;)
      for (ProductRelatedComponent prc : classPrcs) {
        Id classificationId = prc.ChildProductClassificationId;

        // Skip if the qualified-product polymorphic path already handled this classification
        if (
          qualifiesForClassification &&
          classificationId == commonClassificationId
        )
          continue;

        CMLType classType = ensureClassificationType(
          classificationId,
          null,
          typeMap,
          usedNames
        );
        if (classType == null)
          continue;

        // Ensure all inheriting product types exist in typeMap so Type Quip:Software is emitted
        List<Product2> productsUnderClass = classProductsMap.containsKey(
            classificationId
          )
          ? classProductsMap.get(classificationId)
          : new List<Product2>();
        for (Product2 prod : productsUnderClass) {
          ensureProduct2Type(prod.Id, typeMap, usedNames);
        }

        // One polymorphic relation targeting the classification base type
        Boolean relExists = false;
        for (CMLRel existing : parentType.relations) {
          if (existing.targetTypeName == classType.name) {
            relExists = true;
            break;
          }
        }
        if (relExists)
          continue;

        CMLRel rel = new CMLRel();
        rel.name = CMLNameUtils.sanitizeCmlName(classType.rawName)
          .toLowerCase();
        rel.targetTypeName = classType.name;
        rel.prcId = prc.Id;
        rel.pcgId = pcg.Id;
        rel.isQualifiedClassificationRelation = true;
        rel.classificationId = classificationId;
        if (prc.MinQuantity != null) {
          rel.minCardinality = prc.MinQuantity.intValue();
        } else if (prc.IsComponentRequired == true) {
          rel.minCardinality = 1;
        } else {
          rel.minCardinality = 0;
        }
        rel.maxCardinality = prc.MaxQuantity != null
          ? prc.MaxQuantity.intValue()
          : 999;
        parentType.relations.add(rel);
      }
    }
  }

  private static CMLRel buildRelFromPrc(
    ProductRelatedComponent prc,
    CMLType childType
  ) {
    return buildRelFromPrc(prc, childType, null);
  }

  private static CMLRel buildRelFromPrc(
    ProductRelatedComponent prc,
    CMLType childType,
    Id pcgIdParam
  ) {
    CMLRel rel = new CMLRel();
    rel.name = childType.name.toLowerCase();
    rel.targetTypeName = childType.name;
    rel.prcId = prc.Id;
    rel.pcgId = pcgIdParam != null ? pcgIdParam : prc.ProductComponentGroupId;
    // Min cardinality: explicit MinQuantity > isRequired fallback (1) > default (0)
    if (prc.MinQuantity != null) {
      rel.minCardinality = prc.MinQuantity.intValue();
    } else if (prc.IsComponentRequired == true) {
      rel.minCardinality = 1;
    } else {
      rel.minCardinality = 0;
    }
    // Max cardinality: explicit MaxQuantity > isRequired fallback (999) > default (999)
    Integer maxQ = prc.MaxQuantity != null ? prc.MaxQuantity.intValue() : null;
    if (maxQ == null)
      maxQ = 999;
    rel.maxCardinality = maxQ;

    if (prc.IsDefaultComponent == true) {
      CMLDefaultComponent dc = new CMLDefaultComponent();
      dc.typeName = childType.name;
      dc.quantity = prc.Quantity;
      rel.defaultComponents.add(dc);
    }
    return rel;
  }

  private static String getSourceContextNodeForPcgName(String pcgName) {
    if (pcgName == null)
      return null;
    if (pcgName.equalsIgnoreCase('Quote Line Items')) {
      return 'SalesTransaction.SalesTransactionItem';
    } else if (pcgName.equalsIgnoreCase('Asset Line Items')) {
      return 'Asset';
    }
    return null;
  }

  private static void addClassificationRelation(
    ProductRelatedComponent prc,
    CMLType ownerType,
    Map<Id, CMLType> typeMap,
    Set<String> usedNames
  ) {
    Id classificationId = prc.ChildProductClassificationId;
    // Ensure classification type exists (e.g., "type Software : LineItem;")
    CMLType classType = ensureClassificationType(
      classificationId,
      null,
      typeMap,
      usedNames
    );
    if (classType == null)
      return;

    // Single relation using classification name (aligns with pcmGenerator)
    CMLRel rel = new CMLRel();
    rel.name = CMLNameUtils.sanitizeCmlName(classType.rawName).toLowerCase();
    rel.targetTypeName = classType.name;
    rel.prcId = prc.Id;
    rel.pcgId = prc.ProductComponentGroupId;
    if (prc.MinQuantity != null) {
      rel.minCardinality = prc.MinQuantity.intValue();
    } else if (prc.IsComponentRequired == true) {
      rel.minCardinality = 1;
    } else {
      rel.minCardinality = 0;
    }
    Integer maxQ = prc.MaxQuantity != null ? prc.MaxQuantity.intValue() : null;
    if (maxQ == null)
      maxQ = 999;
    rel.maxCardinality = maxQ;

    if (prc.IsDefaultComponent == true) {
      CMLDefaultComponent dc = new CMLDefaultComponent();
      dc.typeName = classType.name;
      dc.quantity = prc.Quantity;
      rel.defaultComponents.add(dc);
    }
    ownerType.relations.add(rel);
  }

  private static CMLType ensureProduct2Type(
    Id product2Id,
    Map<Id, CMLType> typeMap,
    Set<String> usedNames
  ) {
    if (typeMap.containsKey(product2Id))
      return typeMap.get(product2Id);

    // Query product name and classification
    List<Product2> products = [
      SELECT
        Id,
        Name,
        BasedOnId,
        BasedOn.Name,
        RecordType.DeveloperName,
        Config_Splittable__c
      FROM Product2
      WHERE Id = :product2Id
      LIMIT 1
    ];
    if (products.isEmpty())
      return null;

    Product2 p = products[0];
    String typeName = ensureUniqueName(
      CMLNameUtils.toPascalCase(p.Name),
      usedNames
    );

    CMLType type = new CMLType();
    type.name = typeName;
    type.referenceObjectId = product2Id;
    type.isVirtual =
      p.RecordType != null &&
      p.RecordType.DeveloperName == 'Virtual';
    if (type.isVirtual) {
      type.properties.put('virtual', true);
      typeMap.put(product2Id, type);
      return type;
    }

    // Inherit from ProductClassification if available, otherwise LineItem
    if (p.BasedOnId != null) {
      CMLType classType = ensureClassificationType(
        p.BasedOnId,
        p.BasedOn.Name,
        typeMap,
        usedNames
      );
      type.parentTypeName = classType != null ? classType.name : 'LineItem';
    } else {
      type.parentTypeName = 'LineItem';
    }
    applySplitProperty(p, type);

    typeMap.put(product2Id, type);
    return type;
  }

  private static void applySplitProperty(Product2 p, CMLType t) {
    if (String.isBlank(p.Config_Splittable__c))
      return;
    String val = p.Config_Splittable__c.trim().toLowerCase();
    if (val == 'force') {
      t.properties.put('split', true);
    } else if (val == 'forbidden') {
      t.properties.put('split', false);
    }
  }

  private static CMLType ensureClassificationType(
    Id classificationId,
    String classificationName,
    Map<Id, CMLType> typeMap,
    Set<String> usedNames
  ) {
    if (typeMap.containsKey(classificationId))
      return typeMap.get(classificationId);

    String rawName;
    if (String.isNotBlank(classificationName)) {
      rawName = classificationName;
    } else {
      // Fallback: query if name not provided
      List<ProductClassification> pcs = [
        SELECT Id, Name
        FROM ProductClassification
        WHERE Id = :classificationId
        LIMIT 1
      ];
      if (pcs.isEmpty())
        return null;
      rawName = pcs[0].Name;
    }

    String typeName = ensureUniqueName(
      CMLNameUtils.toPascalCase(rawName),
      usedNames
    );

    CMLType type = new CMLType();
    type.name = typeName;
    type.rawName = rawName;
    type.referenceObjectId = classificationId;
    type.parentTypeName = 'LineItem'; // Classification inherits from LineItem

    typeMap.put(classificationId, type);
    return type;
  }

  private static void bulkFetchAttributes(
    Set<Id> product2Ids,
    Map<Id, CMLType> typeMap,
    Set<String> usedNames
  ) {
    // Query all ProductAttributeDefinitions for these products
    List<ProductAttributeDefinition> pads = [
      SELECT
        Id,
        Product2Id,
        AttributeDefinition.DeveloperName,
        AttributeDefinition.DataType,
        AttributeDefinition.PicklistId,
        DefaultValue,
        IsReadOnly
      FROM ProductAttributeDefinition
      WHERE Product2Id IN :product2Ids AND AttributeDefinition.IsActive = TRUE
      ORDER BY Product2Id, AttributeDefinition.DeveloperName
    ];

    // Collect all picklist IDs for bulk fetch
    Set<Id> picklistIds = new Set<Id>();
    for (ProductAttributeDefinition pad : pads) {
      if (pad.AttributeDefinition.PicklistId != null) {
        picklistIds.add(pad.AttributeDefinition.PicklistId);
      }
    }

    // Bulk fetch picklist values
    Map<Id, List<String>> picklistValuesMap = new Map<Id, List<String>>();
    if (!picklistIds.isEmpty()) {
      List<AttributePicklistValue> apvs = [
        SELECT Id, Name, PicklistId, IsDefault
        FROM AttributePicklistValue
        WHERE PicklistId IN :picklistIds
        ORDER BY PicklistId, Sequence ASC
      ];
      for (AttributePicklistValue apv : apvs) {
        if (!picklistValuesMap.containsKey(apv.PicklistId)) {
          picklistValuesMap.put(apv.PicklistId, new List<String>());
        }
        picklistValuesMap.get(apv.PicklistId).add(apv.Name);
      }
    }

    // Assign attributes to types
    for (ProductAttributeDefinition pad : pads) {
      CMLType type = typeMap.get(pad.Product2Id);
      if (type == null)
        continue;

      String dataType = pad.AttributeDefinition.DataType;
      // Skip DATETIME (Visual Builder does this)
      if (dataType == 'DATETIME')
        continue;

      CMLAttr attr = new CMLAttr();
      attr.name = pad.AttributeDefinition.DeveloperName;
      attr.dataType = mapDataType(dataType);

      // Picklist domain values
      if (pad.AttributeDefinition.PicklistId != null) {
        List<String> vals = picklistValuesMap.get(
          pad.AttributeDefinition.PicklistId
        );
        if (vals != null)
          attr.domainValues = vals;
      }

      // Properties
      if (String.isNotBlank(pad.DefaultValue)) {
        attr.defaultValue = pad.DefaultValue;
      }
      if (pad.IsReadOnly == true) {
        attr.properties.put('configurable', false);
      }

      type.attributes.add(attr);
    }
  }

  private static void bulkFetchClassificationAttributes(
    Set<Id> classificationIds,
    Map<Id, CMLType> typeMap
  ) {
    List<ProductClassificationAttr> pcas = [
      SELECT
        Id,
        ProductClassificationId,
        AttributeDefinition.DeveloperName,
        AttributeDefinition.DataType,
        AttributeDefinition.PicklistId,
        DefaultValue,
        IsReadOnly
      FROM ProductClassificationAttr
      WHERE
        ProductClassificationId IN :classificationIds
        AND AttributeDefinition.IsActive = TRUE
      ORDER BY ProductClassificationId, AttributeDefinition.DeveloperName
    ];

    // Collect picklist IDs
    Set<Id> picklistIds = new Set<Id>();
    for (ProductClassificationAttr pca : pcas) {
      if (pca.AttributeDefinition.PicklistId != null) {
        picklistIds.add(pca.AttributeDefinition.PicklistId);
      }
    }

    // Bulk fetch picklist values
    Map<Id, List<String>> picklistValuesMap = new Map<Id, List<String>>();
    if (!picklistIds.isEmpty()) {
      List<AttributePicklistValue> apvs = [
        SELECT Id, Name, PicklistId
        FROM AttributePicklistValue
        WHERE PicklistId IN :picklistIds
        ORDER BY PicklistId, Sequence ASC
      ];
      for (AttributePicklistValue apv : apvs) {
        if (!picklistValuesMap.containsKey(apv.PicklistId)) {
          picklistValuesMap.put(apv.PicklistId, new List<String>());
        }
        picklistValuesMap.get(apv.PicklistId).add(apv.Name);
      }
    }

    // Assign attributes to classification types
    for (ProductClassificationAttr pca : pcas) {
      CMLType type = typeMap.get(pca.ProductClassificationId);
      if (type == null)
        continue;

      String dataType = pca.AttributeDefinition.DataType;
      if (dataType == 'DATETIME')
        continue;

      CMLAttr attr = new CMLAttr();
      attr.name = pca.AttributeDefinition.DeveloperName;
      attr.dataType = mapDataType(dataType);

      if (pca.AttributeDefinition.PicklistId != null) {
        List<String> vals = picklistValuesMap.get(
          pca.AttributeDefinition.PicklistId
        );
        if (vals != null)
          attr.domainValues = vals;
      }

      if (String.isNotBlank(pca.DefaultValue)) {
        attr.defaultValue = pca.DefaultValue;
      }
      if (pca.IsReadOnly == true) {
        attr.properties.put('configurable', false);
      }

      type.attributes.add(attr);
    }
  }

  private static String mapDataType(String sfDataType) {
    if (sfDataType == 'Number' || sfDataType == 'NUMBER')
      return 'decimal(2)';
    if (sfDataType == 'CURRENCY' || sfDataType == 'PERCENT')
      return 'decimal(2)';
    if (sfDataType == 'CHECKBOX' || sfDataType == 'BOOLEAN')
      return 'boolean';
    if (sfDataType == 'DATE')
      return 'date';
    return 'string'; // TEXT, PICKLIST, etc.
  }

  // ==================== PHASE 3: INJECT SNIPPETS ====================

  private static void injectSnippets(
    Map<Id, CMLType> typeMap,
    Map<String, List<CMLSnippet__c>> snippetsByProduct,
    Map<Id, String> pcgNameMap
  ) {
    // Build ID→name translation map once
    Map<String, String> idToNameMap = buildIdTranslationMap(
      typeMap,
      pcgNameMap
    );

    for (String key : snippetsByProduct.keySet()) {
      List<CMLSnippet__c> snippets = snippetsByProduct.get(key);

      for (CMLSnippet__c s : snippets) {
        if (String.isBlank(s.CML__c))
          continue;

        // Strip @(...) annotation prefix, check if active
        String cmlCode = stripAnnotationPrefix(s.CML__c);
        if (!isSnippetActive(s.CML__c))
          continue;

        if (
          s.Object__c == 'Product2' &&
          s.Type__c == 'constraint' &&
          s.ParentProduct2__c != null
        ) {
          CMLType type = typeMap.get(s.ParentProduct2__c);
          if (type != null && String.isNotBlank(cmlCode)) {
            // Translate IDs to PascalCase names
            String translated = translateConstraintIds(cmlCode, idToNameMap);
            // Ensure constraint ends with semicolon
            translated = translated.trim();
            if (!translated.endsWith(';'))
              translated += ';';
            // Preserve non-active constraint annotations (e.g., abort)
            String prefix = extractAnnotationPrefix(s.CML__c);
            if (String.isNotBlank(prefix)) {
              Map<String, Object> constraintProps = new Map<String, Object>();
              parseAnnotationIntoProperties(prefix, constraintProps);
              constraintProps.remove('active');
              if (!constraintProps.isEmpty()) {
                translated =
                  generateAnnotation(constraintProps) +
                  '\n    ' +
                  translated;
              }
            }
            type.constraints.add(translated);
          }
        } else if (
          s.Object__c == 'Product2' &&
          s.Type__c == 'annotation' &&
          s.ParentProduct2__c != null
        ) {
          CMLType type = typeMap.get(s.ParentProduct2__c);
          if (type != null) {
            String raw = s.CML__c;
            // Type-level annotations (generic parsing)
            if (String.isBlank(s.Label__c) || s.Label__c == 'Type Annotation') {
              parseAnnotationIntoProperties(raw, type.properties);
            }
            // F-01: Attribute-level annotations (Label__c = attribute developer name)
            if (
              String.isNotBlank(s.Label__c) && s.Label__c != 'Type Annotation'
            ) {
              for (CMLAttr attr : type.attributes) {
                if (attr.name == s.Label__c) {
                  parseAnnotationIntoProperties(raw, attr.properties);
                  attr.hasUserAnnotation = true;
                  break;
                }
              }
            }
          }
        }
        // F-01: Variable snippets -> parse into CMLAttr, add to type
        else if (
          s.Object__c == 'Product2' &&
          s.Type__c == 'variable' &&
          s.ParentProduct2__c != null
        ) {
          CMLType type = typeMap.get(s.ParentProduct2__c);
          if (type != null) {
            CMLAttr varAttr = parseVariableSnippet(s);
            if (varAttr != null) {
              type.attributes.add(varAttr);
            }
          }
        }
        // Classification-level variable snippets -> parse into CMLAttr, add to classification type
        else if (
          s.Object__c == 'ProductClassification' &&
          s.Type__c == 'variable' &&
          s.ParentProductClassification__c != null
        ) {
          CMLType classType = typeMap.get(s.ParentProductClassification__c);
          if (classType != null) {
            CMLAttr varAttr = parseVariableSnippet(s);
            if (varAttr != null) {
              classType.attributes.add(varAttr);
            }
          }
        }
        // Classification-level constraint snippets
        else if (
          s.Object__c == 'ProductClassification' &&
          s.Type__c == 'constraint' &&
          s.ParentProductClassification__c != null
        ) {
          CMLType classType = typeMap.get(s.ParentProductClassification__c);
          if (classType != null && String.isNotBlank(cmlCode)) {
            String translated = translateConstraintIds(cmlCode, idToNameMap);
            translated = translated.trim();
            if (!translated.endsWith(';'))
              translated += ';';
            // Preserve non-active constraint annotations (e.g., abort)
            String classPrefix = extractAnnotationPrefix(s.CML__c);
            if (String.isNotBlank(classPrefix)) {
              Map<String, Object> classConstraintProps = new Map<String, Object>();
              parseAnnotationIntoProperties(classPrefix, classConstraintProps);
              classConstraintProps.remove('active');
              if (!classConstraintProps.isEmpty()) {
                translated =
                  generateAnnotation(classConstraintProps) +
                  '\n    ' +
                  translated;
              }
            }
            classType.constraints.add(translated);
          }
        }
        // Classification-level annotation snippets (type-level and attribute-level)
        else if (
          s.Object__c == 'ProductClassification' &&
          s.Type__c == 'annotation' &&
          s.ParentProductClassification__c != null
        ) {
          CMLType classType = typeMap.get(s.ParentProductClassification__c);
          if (classType != null) {
            String raw = s.CML__c;
            if (String.isBlank(s.Label__c) || s.Label__c == 'Type Annotation') {
              parseAnnotationIntoProperties(raw, classType.properties);
            }
            if (
              String.isNotBlank(s.Label__c) && s.Label__c != 'Type Annotation'
            ) {
              for (CMLAttr attr : classType.attributes) {
                if (attr.name == s.Label__c) {
                  parseAnnotationIntoProperties(raw, attr.properties);
                  attr.hasUserAnnotation = true;
                  break;
                }
              }
            }
          }
        }
        // Classification attribute-level annotation snippets
        else if (
          s.Object__c == 'ProductClassificationAttr' &&
          s.Type__c == 'annotation'
        ) {
          Id classId = s.ParentProductClassificationAttr__r
            ?.ProductClassificationId;
          String attrDevName = s.ParentProductClassificationAttr__r
            ?.AttributeDefinition
            ?.DeveloperName;
          if (classId != null && attrDevName != null) {
            // First try classification type, then fall through to all types
            CMLType classType = typeMap.get(classId);
            if (classType != null) {
              for (CMLAttr attr : classType.attributes) {
                if (attr.name == attrDevName) {
                  parseAnnotationIntoProperties(s.CML__c, attr.properties);
                  attr.hasUserAnnotation = true;
                }
              }
            }
            // Also apply to product types that inherit these attributes
            for (CMLType type : typeMap.values()) {
              if (type.referenceObjectId == classId)
                continue; // skip classification type itself
              for (CMLAttr attr : type.attributes) {
                if (attr.name == attrDevName) {
                  parseAnnotationIntoProperties(s.CML__c, attr.properties);
                  attr.hasUserAnnotation = true;
                }
              }
            }
          }
        }
        // Relation body variables (rel_variable snippets) — Product2 parent
        else if (
          s.Type__c == 'rel_variable' &&
          s.ParentProduct2__c != null &&
          s.ParentProductComponentGroup__c != null
        ) {
          CMLType parentType = typeMap.get(s.ParentProduct2__c);
          if (parentType != null) {
            for (CMLRel rel : parentType.relations) {
              if (rel.pcgId == s.ParentProductComponentGroup__c) {
                rel.bodyVariables.add(parseRelBodyVariable(s));
                break;
              }
            }
          }
        }
        // Relation body variables — ProductClassification parent
        else if (
          s.Type__c == 'rel_variable' &&
          s.ParentProductClassification__c != null &&
          s.ParentProductComponentGroup__c != null
        ) {
          // Find the relation by PCG ID across all types
          Boolean found = false;
          for (CMLType type : typeMap.values()) {
            if (found)
              break;
            for (CMLRel rel : type.relations) {
              if (rel.pcgId == s.ParentProductComponentGroup__c) {
                rel.bodyVariables.add(parseRelBodyVariable(s));
                found = true;
                break;
              }
            }
          }
        }
        // Relationship annotations (relAnnotation snippets)
        else if (
          s.Type__c == 'relAnnotation' &&
          s.ParentProduct2__c != null &&
          String.isNotBlank(s.Label__c)
        ) {
          // Label__c holds childProductId; classification-relation nodes may
          // have stored a composite "pcgId_classificationId" — extract the
          // pcgId portion so Id.valueOf() doesn't crash.
          String labelStr = s.Label__c;
          if (labelStr.contains('_')) {
            labelStr = labelStr.substringBefore('_');
          }
          Id childProductId;
          try {
            childProductId = Id.valueOf(labelStr);
          } catch (Exception e) {
            continue;
          }
          Boolean found = false;

          // Try direct relations on parent product type
          CMLType type = typeMap.get(s.ParentProduct2__c);
          if (type != null) {
            for (CMLRel rel : type.relations) {
              // Polymorphic classification-relation: node.id = pcgId, match by rel.pcgId
              if (
                rel.isQualifiedClassificationRelation &&
                rel.pcgId != null &&
                rel.pcgId == childProductId
              ) {
                parseAnnotationIntoProperties(s.CML__c, rel.properties);
                found = true;
                break;
              }
              // Regular relation: match target type by child product Id
              for (CMLType targetType : typeMap.values()) {
                if (
                  targetType.referenceObjectId == childProductId &&
                  targetType.name == rel.targetTypeName
                ) {
                  parseAnnotationIntoProperties(s.CML__c, rel.properties);
                  found = true;
                  break;
                }
              }
              if (found)
                break;
            }
          }

        }
      }
    }
  }

  /**
   * Strip @(...) annotation prefix from snippet CML.
   * e.g., "@(active=true)\nconstraint(...)" → "constraint(...)"
   */
  private static String stripAnnotationPrefix(String cml) {
    if (String.isBlank(cml))
      return cml;
    // Remove leading @(...) and any whitespace/newline after it
    String stripped = cml.replaceFirst('^@\\([^)]*\\)\\s*', '');
    return stripped.trim();
  }

  /**
   * Parse a rel_variable CMLSnippet into a CMLRelBodyVar.
   */
  private static CMLRelBodyVar parseRelBodyVariable(CMLSnippet__c s) {
    CMLRelBodyVar bv = new CMLRelBodyVar();
    bv.name = s.Label__c;
    String cml = s.CML__c != null ? s.CML__c : '';
    String annPart = extractAnnotationPrefix(cml);
    String exprPart = annPart != null
      ? cml.substringAfter(annPart).trim()
      : cml;
    Integer eqIdx = exprPart.indexOf('=');
    bv.expression = eqIdx > 0 ? exprPart.substring(eqIdx + 1).trim() : exprPart;
    if (bv.expression.endsWith(';')) {
      bv.expression = bv.expression.substring(0, bv.expression.length() - 1)
        .trim();
    }
    if (annPart != null) {
      parseAnnotationIntoProperties(annPart, bv.properties);
    }
    return bv;
  }

  /**
   * Extract the @(...) annotation prefix from snippet CML.
   * e.g., "@(active=true, abort=true)\nconstraint(...)" → "@(active=true, abort=true)"
   * Returns null if no annotation prefix found.
   */
  private static String extractAnnotationPrefix(String cml) {
    if (String.isBlank(cml))
      return null;
    Pattern p = Pattern.compile('^@\\([^)]*\\)');
    Matcher m = p.matcher(cml);
    if (m.find()) {
      return m.group(0);
    }
    return null;
  }

  /**
   * Check if snippet is active from its @(...) annotation.
   * Default = true if no annotation or no active= found.
   */
  private static Boolean isSnippetActive(String cml) {
    if (String.isBlank(cml))
      return true;
    Pattern p = Pattern.compile('^@\\(([^)]*)\\)');
    Matcher m = p.matcher(cml);
    if (m.find()) {
      String annotationContent = m.group(1);
      if (annotationContent.contains('active=false'))
        return false;
    }
    return true;
  }

  /**
   * F-01: Parse a variable CMLSnippet into a CMLAttr.
   * CML format: "@(defaultValue="10")\ndecimal(2) MyVar;" or "string MyVar = ["a", "b"];"
   */
  private static CMLAttr parseVariableSnippet(CMLSnippet__c varSnippet) {
    String cml = varSnippet.CML__c;
    if (String.isBlank(cml))
      return null;

    CMLAttr attr = new CMLAttr();
    attr.name = varSnippet.Label__c;
    attr.isUserVariable = true;

    // Parse annotation properties from @(...) prefix
    Pattern annPattern = Pattern.compile('^@\\(([^)]*)\\)');
    Matcher annMatcher = annPattern.matcher(cml.trim());
    if (annMatcher.find()) {
      parseAnnotationIntoProperties(annMatcher.group(1), attr.properties);
      attr.properties.remove('active');
    }

    // Parse declaration (after stripping annotation)
    String declaration = stripAnnotationPrefix(cml)
      .trim()
      .replaceFirst(';$', '')
      .trim();
    Integer spaceIdx = declaration.indexOf(' ');
    if (spaceIdx > 0) {
      attr.dataType = declaration.substring(0, spaceIdx).trim();
      String rest = declaration.substring(spaceIdx + 1).trim();

      // Check for default value or domain values
      Integer eqIdx = rest.indexOf('=');
      if (eqIdx > 0) {
        String valPart = rest.substring(eqIdx + 1).trim();
        if (valPart.startsWith('[') && valPart.endsWith(']')) {
          // Domain values: = ["a", "b"]
          String domainInner = valPart.substring(1, valPart.length() - 1);
          for (String val : domainInner.split(',')) {
            String trimVal = val.trim().replaceAll('^"|"$', '');
            if (String.isNotBlank(trimVal)) {
              attr.domainValues.add(trimVal);
            }
          }
        } else {
          // Single default value: = "Sharath"
          attr.defaultValue = valPart.replaceAll('^"|"$', '');
        }
      }
    } else {
      attr.dataType = 'string';
    }

    return attr;
  }

  /**
   * Build a map of ID-based patterns → PascalCase/lowercase names for constraint translation.
   * Handles: REL_ProductRelatedComponent_<id>, REL_ProductComponentGroup_<id>, Product2_<id>
   */
  private static Map<String, String> buildIdTranslationMap(
    Map<Id, CMLType> typeMap,
    Map<Id, String> pcgNameMap
  ) {
    Map<String, String> translationMap = new Map<String, String>();

    // Product2 ID → PascalCase type name
    for (Id p2Id : typeMap.keySet()) {
      CMLType t = typeMap.get(p2Id);
      translationMap.put('Product2_' + p2Id, t.name);
    }

    // PRC ID → lowercase relation name (from all types' relations)
    for (CMLType t : typeMap.values()) {
      for (CMLRel rel : t.relations) {
        if (rel.prcId != null) {
          translationMap.put(
            'REL_ProductRelatedComponent_' + rel.prcId,
            rel.name
          );
        }
      }
    }

    // PCG ID → full lowercase name
    for (Id pcgId : pcgNameMap.keySet()) {
      String pcgPascal = pcgNameMap.get(pcgId);
      translationMap.put(
        'REL_ProductComponentGroup_' + pcgId,
        pcgPascal.toLowerCase()
      );
    }

    return translationMap;
  }

  /**
   * Replace ID-based references in constraint text with PascalCase/lowercase names.
   */
  private static String translateConstraintIds(
    String cml,
    Map<String, String> idToNameMap
  ) {
    String result = cml;
    for (String idPattern : idToNameMap.keySet()) {
      if (result.contains(idPattern)) {
        result = result.replace(idPattern, idToNameMap.get(idPattern));
      }
    }
    return result;
  }

  // ==================== PHASE 3.5: PRUNE UNUSED TYPES ====================

  /**
   * Remove types that have no snippet constraints/annotations and aren't
   * referenced in any constraint text. Keep only what's needed for CML.
   */
  private static void pruneUnusedTypes(Map<Id, CMLType> typeMap) {
    // Build name→Id lookup for quick resolution
    Map<String, Id> nameToId = new Map<String, Id>();
    for (Id key : typeMap.keySet()) {
      nameToId.put(typeMap.get(key).name, key);
    }

    // Step 1: Seed — types that have snippet content (constraints or custom properties)
    Set<Id> neededTypeIds = new Set<Id>();
    Set<String> referencedNames = new Set<String>();

    for (Id key : typeMap.keySet()) {
      CMLType t = typeMap.get(key);
      Boolean hasContent = !t.constraints.isEmpty() || !t.properties.isEmpty();

      // F-01: Also seed types that have user variables or user-annotated attributes
      if (!hasContent) {
        for (CMLAttr attr : t.attributes) {
          if (attr.isUserVariable || attr.hasUserAnnotation) {
            hasContent = true;
            break;
          }
        }
      }

      // Also seed types that have annotated relations (relAnnotation snippets inject into rel.properties)
      if (!hasContent) {
        for (CMLRel rel : t.relations) {
          if (!rel.properties.isEmpty() || !rel.bodyVariables.isEmpty()) {
            hasContent = true;
            break;
          }
        }
      }

      if (hasContent) {
        neededTypeIds.add(key);
        // Keep target types of annotated/body-variable relations so they aren't pruned in Step 5
        for (CMLRel rel : t.relations) {
          if (
            (!rel.properties.isEmpty() || !rel.bodyVariables.isEmpty()) &&
            nameToId.containsKey(rel.targetTypeName)
          ) {
            neededTypeIds.add(nameToId.get(rel.targetTypeName));
          }
        }
        // Scan constraint text AND body variable expressions for referenced names
        List<String> textToScan = new List<String>(t.constraints);
        for (CMLRel rel : t.relations) {
          for (CMLRelBodyVar bv : rel.bodyVariables) {
            textToScan.add(bv.expression);
          }
        }
        for (String text : textToScan) {
          Pattern p = Pattern.compile('(\\w+)\\[(\\w+)\\]');
          Matcher m = p.matcher(text);
          while (m.find()) {
            referencedNames.add(m.group(1));
            referencedNames.add(m.group(2));
          }
          Pattern dotP = Pattern.compile('(\\w+)\\.(\\w+)\\[');
          Matcher dotM = dotP.matcher(text);
          while (dotM.find()) {
            referencedNames.add(dotM.group(1));
            referencedNames.add(dotM.group(2));
          }
          Pattern idP = Pattern.compile('\\b(\\w+)\\b');
          Matcher idM = idP.matcher(text);
          while (idM.find()) {
            referencedNames.add(idM.group(1));
          }
        }
      }
    }

    // Step 2: Add types referenced by name in constraint text
    for (Id key : typeMap.keySet()) {
      CMLType t = typeMap.get(key);
      if (
        referencedNames.contains(t.name) ||
        referencedNames.contains(t.name.toLowerCase())
      ) {
        neededTypeIds.add(key);
      }
      for (CMLRel rel : t.relations) {
        if (
          referencedNames.contains(rel.name) ||
          referencedNames.contains(rel.targetTypeName)
        ) {
          neededTypeIds.add(key);
          if (nameToId.containsKey(rel.targetTypeName)) {
            neededTypeIds.add(nameToId.get(rel.targetTypeName));
          }
        }
      }
    }

    // Step 2b: ALWAYS keep parent classification types when child type is kept
    // Inheritance means child types can reference parent attributes in constraints
    Set<Id> parentClassIds = new Set<Id>();
    for (Id key : neededTypeIds) {
      CMLType t = typeMap.get(key);
      if (
        t != null &&
        String.isNotBlank(t.parentTypeName) &&
        t.parentTypeName != 'LineItem' &&
        nameToId.containsKey(t.parentTypeName)
      ) {
        parentClassIds.add(nameToId.get(t.parentTypeName));
      }
    }
    neededTypeIds.addAll(parentClassIds);

    // Step 2d: Classification polymorphic relations — if ANY subtype is referenced, keep ALL subtypes.
    // This ensures order() directive doesn't reference undefined types.
    // IMPORTANT: Only applies to QUALIFIED polymorphic relations (isQualifiedClassificationRelation = true)

    // First, find all qualified polymorphic relations and their classification IDs
    Set<Id> qualifiedClassificationIds = new Set<Id>();
    for (Id key : typeMap.keySet()) {
      CMLType t = typeMap.get(key);
      for (CMLRel rel : t.relations) {
        if (
          rel.isQualifiedClassificationRelation && rel.classificationId != null
        ) {
          qualifiedClassificationIds.add(rel.classificationId);
          System.debug(
            'Found qualified polymorphic relation: ' +
              rel.name +
              ' for classification: ' +
              rel.classificationId
          );
        }
      }
    }

    // If no qualified polymorphic relations exist, skip this step
    if (!qualifiedClassificationIds.isEmpty()) {
      // Find classification parent names for qualified relations
      Set<String> qualifiedClassificationNames = new Set<String>();
      for (Id classId : qualifiedClassificationIds) {
        CMLType classType = typeMap.get(classId);
        if (classType != null) {
          qualifiedClassificationNames.add(classType.name);
          System.debug(
            'Qualified classification: ' +
              classType.name +
              ' (Id: ' +
              classId +
              ')'
          );
        }
      }

      // Check which qualified classifications have at least one referenced subtype
      // OR the classification parent type itself is referenced (e.g. via table constraint)
      Set<String> classificationParents = new Set<String>();
      for (Id key : neededTypeIds) {
        CMLType t = typeMap.get(key);
        if (t == null)
          continue;
        // If this type is a subtype of a qualified classification, keep all siblings
        if (
          String.isNotBlank(t.parentTypeName) &&
          qualifiedClassificationNames.contains(t.parentTypeName)
        ) {
          classificationParents.add(t.parentTypeName);
          System.debug(
            '  Subtype ' +
              t.name +
              ' is referenced, will keep all subtypes of ' +
              t.parentTypeName
          );
        }
        // If this type IS a qualified classification parent, keep all its subtypes
        if (qualifiedClassificationNames.contains(t.name)) {
          classificationParents.add(t.name);
          System.debug(
            '  Classification parent ' +
              t.name +
              ' is directly referenced, will keep all subtypes'
          );
        }
      }

      // Add ALL subtypes of these qualified classification parents
      for (Id key : typeMap.keySet()) {
        CMLType t = typeMap.get(key);
        if (
          t != null &&
          String.isNotBlank(t.parentTypeName) &&
          classificationParents.contains(t.parentTypeName)
        ) {
          neededTypeIds.add(key);
        }
      }
    }

    // Step 3: Transitive closure — only follow relations/groups that are referenced
    // in constraint text. allowMissingRelations = "true" handles unreferenced ones.
    Integer prevSize = 0;
    while (neededTypeIds.size() != prevSize) {
      prevSize = neededTypeIds.size();
      Set<Id> toAdd = new Set<Id>();
      for (Id key : neededTypeIds) {
        CMLType t = typeMap.get(key);
        if (t == null)
          continue;
        // Keep parent classification type ONLY if referenced in constraint text
        if (
          String.isNotBlank(t.parentTypeName) &&
          t.parentTypeName != 'LineItem' &&
          nameToId.containsKey(t.parentTypeName) &&
          (referencedNames.contains(t.parentTypeName) ||
          referencedNames.contains(t.parentTypeName.toLowerCase()))
        ) {
          toAdd.add(nameToId.get(t.parentTypeName));
        }
        // Only follow relations that are referenced in constraint text
        for (CMLRel rel : t.relations) {
          if (
            nameToId.containsKey(rel.targetTypeName) &&
            (referencedNames.contains(rel.name) ||
            referencedNames.contains(rel.targetTypeName) ||
            referencedNames.contains(rel.targetTypeName.toLowerCase()))
          ) {
            toAdd.add(nameToId.get(rel.targetTypeName));
          }
        }
      }
      neededTypeIds.addAll(toAdd);
    }

    // Step 4: Remove unneeded types
    Set<Id> toRemove = new Set<Id>();
    for (Id key : typeMap.keySet()) {
      if (!neededTypeIds.contains(key)) {
        toRemove.add(key);
      }
    }
    // Collect removed type names so we can fix dangling parent references
    Set<String> removedTypeNames = new Set<String>();
    for (Id key : toRemove) {
      removedTypeNames.add(typeMap.get(key).name);
      typeMap.remove(key);
    }

    // Step 4b: If a type's parent classification was removed, fall back to LineItem
    for (CMLType t : typeMap.values()) {
      if (
        String.isNotBlank(t.parentTypeName) &&
        removedTypeNames.contains(t.parentTypeName)
      ) {
        t.parentTypeName = 'LineItem';
      }
    }

    // Step 5: Prune relations that point to removed types
    for (CMLType t : typeMap.values()) {
      List<CMLRel> keptRels = new List<CMLRel>();
      for (CMLRel rel : t.relations) {
        if (
          nameToId.containsKey(rel.targetTypeName) &&
          typeMap.containsKey(nameToId.get(rel.targetTypeName))
        ) {
          keptRels.add(rel);
        }
      }
      t.relations = keptRels;
    }

    // Step 6: Prune attributes not referenced in any constraint text
    // Collect all constraint text into one string for lookup
    String allConstraintText = '';
    for (CMLType t : typeMap.values()) {
      for (String c : t.constraints) {
        allConstraintText += ' ' + c;
      }
      for (CMLRel rel : t.relations) {
        for (CMLRelBodyVar bv : rel.bodyVariables) {
          allConstraintText += ' ' + bv.expression;
        }
      }
    }
    // For each type, keep only attributes mentioned in constraints,
    // plus F-01: user-defined variables and attributes with user annotations
    for (CMLType t : typeMap.values()) {
      List<CMLAttr> keptAttrs = new List<CMLAttr>();
      for (CMLAttr attr : t.attributes) {
        // F-01: Always keep user-defined variables
        if (attr.isUserVariable) {
          keptAttrs.add(attr);
          continue;
        }
        // F-01: Keep attributes with user-defined annotations
        if (attr.hasUserAnnotation) {
          keptAttrs.add(attr);
          continue;
        }
        // Keep if referenced in constraint text (word-boundary match)
        Pattern attrPattern = Pattern.compile('\\b' + attr.name + '\\b');
        Matcher attrMatcher = attrPattern.matcher(allConstraintText);
        if (attrMatcher.find()) {
          keptAttrs.add(attr);
        }
      }
      t.attributes = keptAttrs;
    }
  }

  private static void parseAnnotationIntoProperties(
    String annotation,
    Map<String, Object> props
  ) {
    // Parse @(key = value, key2 = "value2") format
    Pattern p = Pattern.compile('(\\w+)\\s*=\\s*(?:"([^"]*)"|(\\w+))');
    Matcher m = p.matcher(annotation);
    while (m.find()) {
      String propName = m.group(1);
      String propValue = m.group(2) != null ? m.group(2) : m.group(3);
      if (propValue == 'true') {
        props.put(propName, true);
      } else if (propValue == 'false') {
        props.put(propName, false);
      } else if (propValue != null && propValue.isNumeric()) {
        props.put(propName, Integer.valueOf(propValue));
      } else {
        props.put(propName, propValue);
      }
    }
  }

  // ==================== PHASE 4: GENERATE CML ====================

  private static String generateCML(Map<Id, CMLType> typeMap) {
    if (typeMap.isEmpty())
      return '// No CML types generated\n';

    // Always include allowMissingRelations
    String cml = 'property allowMissingRelations = "true";\n';

    // User-defined global properties (extern, property, constant declarations)
    if (!globalPropertyLines.isEmpty()) {
      for (String line : globalPropertyLines) {
        cml += line + '\n';
      }
    }

    // Global constant definitions
    if (!globalConstantLines.isEmpty()) {
      for (String line : globalConstantLines) {
        cml += line + '\n';
      }
    }

    cml += '\n';

    // External variable declarations (global scope)
    if (!externVariableLines.isEmpty()) {
      for (String line : externVariableLines) {
        cml += line + '\n\n';
      }
    }

    cml += '\ntype LineItem;\n\n';

    // Identify classification types (types that other types inherit from)
    Set<String> classificationTypeNames = new Set<String>();
    for (CMLType type : typeMap.values()) {
      if (
        String.isNotBlank(type.parentTypeName) &&
        type.parentTypeName != 'LineItem'
      ) {
        classificationTypeNames.add(type.parentTypeName);
      }
    }

    // Output classification types first (products inherit from them)
    for (CMLType type : typeMap.values()) {
      if (classificationTypeNames.contains(type.name)) {
        cml += generateTypeBlock(type);
      }
    }

    // Then product types
    for (CMLType type : typeMap.values()) {
      if (!classificationTypeNames.contains(type.name)) {
        cml += generateTypeBlock(type);
      }
    }

    return cml;
  }

  private static String generateTypeBlock(CMLType type) {
    String output = '';

    // Single combined annotation
    if (!type.properties.isEmpty()) {
      output += generateAnnotation(type.properties) + '\n';
    }

    // Type declaration
    output += 'type ' + type.name;
    if (String.isNotBlank(type.parentTypeName)) {
      output += ' : ' + type.parentTypeName;
    }

    // Empty type shorthand
    if (
      type.attributes.isEmpty() &&
      type.relations.isEmpty() &&
      type.constraints.isEmpty()
    ) {
      return output + ';\n\n';
    }

    output += ' {\n';

    // Attributes
    for (CMLAttr attr : type.attributes) {
      output += generateAttributeLine(attr);
    }

    // Relations
    for (CMLRel rel : type.relations) {
      output += generateRelationBlock(rel);
    }

    // Constraints (from snippets)
    for (String constraint : type.constraints) {
      // Re-indent multi-line constraints: prepend base indentation to each line
      List<String> lines = constraint.split('\n');
      for (Integer i = 0; i < lines.size(); i++) {
        output += '    ' + lines[i] + '\n';
      }
      output += '\n';
    }

    output += '}\n\n';
    return output;
  }

  private static String generateAnnotation(Map<String, Object> props) {
    List<String> entries = new List<String>();
    for (String key : props.keySet()) {
      Object val = props.get(key);
      if (val instanceof String) {
        entries.add(key + ' = "' + String.valueOf(val) + '"');
      } else {
        entries.add(key + ' = ' + String.valueOf(val));
      }
    }
    return '@(' + String.join(entries, ', ') + ')';
  }

  private static String generateAttributeLine(CMLAttr attr) {
    String output = '';

    // Attribute annotation
    if (!attr.properties.isEmpty()) {
      output += '    ' + generateAnnotation(attr.properties) + '\n';
    }

    // Type and name
    output += '    ' + attr.dataType + ' ' + attr.name;

    // Domain values (picklist) - takes precedence if present
    if (!attr.domainValues.isEmpty()) {
      List<String> quoted = new List<String>();
      for (String v : attr.domainValues) {
        quoted.add('"' + v + '"');
      }
      output += ' = [' + String.join(quoted, ', ') + ']';
    }
    // Single default value (F-01: e.g., string abc = "Sharath", decimal(2) x = 1.5)
    // Only used when there are NO domain values
    else if (String.isNotBlank(attr.defaultValue)) {
      Boolean isExpression = EXPRESSION_PATTERN.matcher(
          attr.defaultValue.trim()
        )
        .find();
      Boolean needsQuotes =
        !isExpression && (attr.dataType == 'string' || attr.dataType == 'date');
      output += needsQuotes
        ? ' = "' + attr.defaultValue + '"'
        : ' = ' + attr.defaultValue;
    }

    output += ';\n\n';
    return output;
  }

  private static String generateRelationBlock(CMLRel rel) {
    String output = '';

    // Relation annotation
    if (!rel.properties.isEmpty()) {
      output += '    ' + generateAnnotation(rel.properties) + '\n';
    }

    // Relation declaration
    output += '    relation ' + rel.name + ' : ' + rel.targetTypeName;

    // Cardinality
    Integer minC = rel.minCardinality != null ? rel.minCardinality : 0;
    Integer maxC = rel.maxCardinality != null ? rel.maxCardinality : 999;
    if (minC == maxC) {
      output += '[' + minC + ']';
    } else {
      output += '[' + minC + '..' + maxC + ']';
    }

    // Order directive for polymorphic relations
    if (rel.orderList != null && !rel.orderList.isEmpty()) {
      output += ' order(';
      for (Integer i = 0; i < rel.orderList.size(); i++) {
        if (i > 0)
          output += ', ';
        output += rel.orderList[i];
      }
      output += ')';
    }

    Boolean hasBody =
      !rel.defaultComponents.isEmpty() || !rel.bodyVariables.isEmpty();
    if (hasBody) {
      output += ' {\n';
      for (CMLRelBodyVar bv : rel.bodyVariables) {
        if (!bv.properties.isEmpty()) {
          output += '        ' + generateAnnotation(bv.properties) + '\n';
        }
        output += '        ' + bv.name + ' = ' + bv.expression + ';\n';
      }
      for (CMLDefaultComponent dc : rel.defaultComponents) {
        output += '        default ' + dc.typeName;
        if (dc.quantity != null && dc.quantity > 0) {
          output += '(' + dc.quantity.intValue() + ')';
        }
        output += ';\n\n';
      }
      output += '    }\n\n';
    } else {
      output += ';\n\n';
    }

    return output;
  }

  // ==================== PHASE 5: DEPLOY ====================

  private static ExpressionSetDefinitionVersion findPCMAllExpressionSet() {
    List<ExpressionSetDefinitionVersion> versions = [
      SELECT
        Id,
        ConstraintModel,
        VersionNumber,
        ExpressionSetDefinition.DeveloperName,
        ExpressionSetDefinition.Id
      FROM ExpressionSetDefinitionVersion
      WHERE ExpressionSetDefinition.DeveloperName = :ALLOWED_EXPRESSION_SET
      ORDER BY VersionNumber DESC
      LIMIT 1
    ];
    if (versions.isEmpty()) {
      throw new CMLGeneratorException(
        'ExpressionSet "' + ALLOWED_EXPRESSION_SET + '" not found.'
      );
    }
    if (
      versions[0].ExpressionSetDefinition.DeveloperName !=
      ALLOWED_EXPRESSION_SET
    ) {
      throw new CMLGeneratorException('Safety check failed.');
    }
    return versions[0];
  }

  private static Id getExpressionSetId() {
    List<ExpressionSet> es = [
      SELECT Id
      FROM ExpressionSet
      WHERE ApiName = :ALLOWED_EXPRESSION_SET
      LIMIT 1
    ];
    if (es.isEmpty()) {
      throw new CMLGeneratorException(
        'ExpressionSet "' + ALLOWED_EXPRESSION_SET + '" not found.'
      );
    }
    return es[0].Id;
  }

  private static String getSessionId() {
    if (String.isNotBlank(cachedSessionId)) {
      return cachedSessionId;
    }
    // VF page returns a full API-valid session ID (unlike UserInfo.getSessionId()
    // which returns a restricted session when called from LWC @AuraEnabled context).
    cachedSessionId = Page.CMLSessionId.getContent().toString().trim();
    if (String.isBlank(cachedSessionId)) {
      throw new CMLGeneratorException('Unable to obtain session ID.');
    }
    return cachedSessionId;
  }

  private static void updateBlob(
    ExpressionSetDefinitionVersion esdv,
    String cmlContent
  ) {
    String compositeUrl =
      '/services/data/' +
      API_VERSION +
      '/composite/sobjects';
    String fullUrl = URL.getOrgDomainUrl().toExternalForm() + compositeUrl;

    String base64Blob = EncodingUtil.base64Encode(Blob.valueOf(cmlContent));
    base64Blob = base64Blob.replace('"', '\\"');

    String jsonBody =
      '{"allOrNone":false,"records":[{"attributes":{"type":"ExpressionSetDefinitionVersion"},' +
      '"Id":"' +
      esdv.Id +
      '","ConstraintModel":"' +
      base64Blob +
      '"}]}';

    HttpRequest req = new HttpRequest();
    req.setEndpoint(fullUrl);
    req.setMethod('PATCH');
    req.setTimeout(120000);
    req.setHeader('Authorization', 'Bearer ' + getSessionId());
    req.setHeader('Content-Type', 'application/json');
    req.setBody(jsonBody);

    HttpResponse res = new Http().send(req);
    if (
      res.getStatusCode() != 200 || res.getBody().contains('"success":false')
    ) {
      throw new CMLGeneratorException('BLOB update failed: ' + res.getBody());
    }
  }

  private static void activateCML(Id expressionSetId, Id esdvId) {
    List<ExpressionSetVersion> versions = [
      SELECT Id, VersionNumber
      FROM ExpressionSetVersion
      WHERE ExpressionSetId = :expressionSetId
      ORDER BY VersionNumber DESC
      LIMIT 1
    ];
    if (versions.isEmpty()) {
      throw new CMLGeneratorException('ExpressionSetVersion not found.');
    }

    String deployUrl =
      '/services/data/' +
      API_VERSION +
      '/industries/constraints/' +
      expressionSetId +
      '/versions/' +
      versions[0].Id;
    String fullUrl = URL.getOrgDomainUrl().toExternalForm() + deployUrl;

    HttpRequest req = new HttpRequest();
    req.setEndpoint(fullUrl);
    req.setMethod('PATCH');
    req.setTimeout(120000);
    req.setHeader('Authorization', 'Bearer ' + getSessionId());
    req.setHeader('Content-Type', 'application/json');
    req.setBody('{"status":"Active"}');

    HttpResponse res = new Http().send(req);
    System.debug('[activateCML] ' + res.getStatusCode() + ': ' + res.getBody());
    if (res.getStatusCode() < 200 || res.getStatusCode() >= 300) {
      throw new CMLGeneratorException(
        'Activation failed (' + res.getStatusCode() + '): ' + res.getBody()
      );
    }
  }

  private static void deleteExpressionSetConstraintObjs(Id expressionSetId) {
    List<ExpressionSetConstraintObj> objs = [
      SELECT Id
      FROM ExpressionSetConstraintObj
      WHERE ExpressionSetId = :expressionSetId
    ];
    if (!objs.isEmpty())
      delete objs;
  }

  private static void createExpressionSetConstraintObjs(
    Id expressionSetId,
    Map<Id, CMLType> typeMap
  ) {
    List<ExpressionSetConstraintObj> toCreate = new List<ExpressionSetConstraintObj>();

    for (CMLType type : typeMap.values()) {
      // Skip virtual types
      if (
        type.properties.containsKey('virtual') &&
        (Boolean) type.properties.get('virtual') == true
      ) {
        continue;
      }

      // Product/classification types → ConstraintModelTagType = 'Type'
      ExpressionSetConstraintObj typeObj = new ExpressionSetConstraintObj();
      typeObj.ExpressionSetId = expressionSetId;
      typeObj.ReferenceObjectId = type.referenceObjectId;
      typeObj.ConstraintModelTag = type.name;
      typeObj.ConstraintModelTagType = 'Type';
      toCreate.add(typeObj);

      // Relation (Port) records
      for (CMLRel rel : type.relations) {
        if (rel.isQualifiedClassificationRelation && rel.pcgId != null) {
          // Qualified classification: create Port for EACH PRC in the PCG
          List<ProductRelatedComponent> prcs = [
            SELECT Id
            FROM ProductRelatedComponent
            WHERE ProductComponentGroupId = :rel.pcgId
          ];

          for (ProductRelatedComponent prc : prcs) {
            ExpressionSetConstraintObj portObj = new ExpressionSetConstraintObj();
            portObj.ExpressionSetId = expressionSetId;
            portObj.ReferenceObjectId = prc.Id; // PRC Id (NOT PCG Id!)
            portObj.ConstraintModelTag = rel.name; // Same tag for all
            portObj.ConstraintModelTagType = 'Port';
            toCreate.add(portObj);
          }
        } else if (rel.prcId != null) {
          // Standard relation: create Port for single PRC
          ExpressionSetConstraintObj portObj = new ExpressionSetConstraintObj();
          portObj.ExpressionSetId = expressionSetId;
          portObj.ReferenceObjectId = rel.prcId;
          portObj.ConstraintModelTag = rel.name;
          portObj.ConstraintModelTagType = 'Port';
          toCreate.add(portObj);
        }
      }
    }

    if (!toCreate.isEmpty())
      insert toCreate;
  }
}
