public with sharing class CMLProductContextService {
  public static Map<String, Object> getProductContext(
    String recordId,
    String objectApiName,
    String cacheBuster
  ) {
    List<Map<String, Object>> productAttributes = new List<Map<String, Object>>();
    List<Map<String, Object>> classificationAttributes = new List<Map<String, Object>>();
    List<Map<String, Object>> bundleTree = new List<Map<String, Object>>();
    String classificationName = '';
    List<Map<String, Object>> variables = new List<Map<String, Object>>();
    List<Map<String, Object>> annotSnippets = new List<Map<String, Object>>();
    String classificationId = null;

    Boolean isVirtualProduct = false;
    if (objectApiName == 'Product2') {
      Product2 product = [
        SELECT Id, Name, BasedOnId, BasedOn.Name, RecordType.DeveloperName
        FROM Product2
        WHERE Id = :recordId
        LIMIT 1
      ];

      isVirtualProduct =
        product.RecordType != null &&
        product.RecordType.DeveloperName != null &&
        product.RecordType.DeveloperName.equalsIgnoreCase('Virtual');

      productAttributes = fetchAttributesForProduct(recordId);

      if (product.BasedOnId != null) {
        classificationId = product.BasedOnId;
        classificationName = product.BasedOn.Name;
        classificationAttributes = fetchAttributesForClassification(
          product.BasedOnId
        );
      }

      buildBundleTreeFlat(recordId, 0, bundleTree, new Set<Id>());

      Set<Id> allTreeProductIds = new Set<Id>();
      allTreeProductIds.add(Id.valueOf(recordId));
      for (Map<String, Object> node : bundleTree) {
        String ntype = (String) node.get('nodeType');
        if (ntype != 'group' && ntype != 'classification-relation') {
          allTreeProductIds.add((Id) node.get('id'));
        } else if ('classification-relation'.equals(ntype)) {
          List<Map<String, Object>> cptsRaw = (List<Map<String, Object>>) node.get(
            'childProductTypes'
          );
          if (cptsRaw != null) {
            for (Map<String, Object> cpt : cptsRaw) {
              if (cpt.containsKey('id') && cpt.get('id') != null) {
                allTreeProductIds.add((Id) cpt.get('id'));
              }
            }
          }
        }
      }
      Map<Id, List<Map<String, Object>>> varsByProduct = new Map<Id, List<Map<String, Object>>>();
      for (CMLSnippet__c v : [
        SELECT Id, Label__c, CML__c, ParentProduct2__c
        FROM CMLSnippet__c
        WHERE Type__c = 'variable' AND ParentProduct2__c IN :allTreeProductIds
        ORDER BY Label__c ASC
      ]) {
        Map<String, Object> vm = new Map<String, Object>{
          'id' => v.Id,
          'name' => v.Label__c,
          'cml' => v.CML__c
        };
        if (!varsByProduct.containsKey(v.ParentProduct2__c)) {
          varsByProduct.put(
            v.ParentProduct2__c,
            new List<Map<String, Object>>()
          );
        }
        varsByProduct.get(v.ParentProduct2__c).add(vm);
      }
      variables = varsByProduct.containsKey(Id.valueOf(recordId))
        ? varsByProduct.get(Id.valueOf(recordId))
        : new List<Map<String, Object>>();

      for (Map<String, Object> node : bundleTree) {
        String ntype = (String) node.get('nodeType');
        if ('group'.equals(ntype)) {
          continue;
        }
        if ('classification-relation'.equals(ntype)) {
          List<Map<String, Object>> cptsRaw = (List<Map<String, Object>>) node.get(
            'childProductTypes'
          );
          if (cptsRaw != null) {
            for (Map<String, Object> cpt : cptsRaw) {
              Id cid = (Id) cpt.get('id');
              if (cid != null && varsByProduct.containsKey(cid)) {
                cpt.put('variables', varsByProduct.get(cid));
              }
            }
          }
        } else {
          Id nid = (Id) node.get('id');
          if (varsByProduct.containsKey(nid)) {
            node.put('variables', varsByProduct.get(nid));
          }
        }
      }

      for (CMLSnippet__c ann : [
        SELECT Id, Label__c, CML__c
        FROM CMLSnippet__c
        WHERE Type__c = 'annotation' AND ParentProduct2__c = :recordId
        ORDER BY Label__c ASC
      ]) {
        annotSnippets.add(
          new Map<String, Object>{
            'id' => ann.Id,
            'name' => ann.Label__c,
            'cml' => ann.CML__c,
            'parentId' => recordId,
            'objectApiName' => 'Product2'
          }
        );
      }

      if (product.BasedOnId != null) {
        for (CMLSnippet__c ann : [
          SELECT Id, Label__c, CML__c
          FROM CMLSnippet__c
          WHERE
            Type__c = 'annotation'
            AND ParentProductClassification__c = :classificationId
          ORDER BY Label__c ASC
        ]) {
          annotSnippets.add(
            new Map<String, Object>{
              'id' => ann.Id,
              'name' => ann.Label__c,
              'cml' => ann.CML__c,
              'parentId' => classificationId,
              'objectApiName' => 'ProductClassification'
            }
          );
        }
      }

      Map<String, Map<String, Object>> relAnnotMap = new Map<String, Map<String, Object>>();
      for (CMLSnippet__c rel : [
        SELECT Id, Label__c, CML__c, ParentProductComponentGroup__c
        FROM CMLSnippet__c
        WHERE Type__c = 'relAnnotation' AND ParentProduct2__c = :recordId
      ]) {
        String relKey =
          (String) rel.ParentProductComponentGroup__c +
          '|' +
          rel.Label__c;
        relAnnotMap.put(
          relKey,
          new Map<String, Object>{ 'id' => rel.Id, 'cml' => rel.CML__c }
        );
      }

      Map<Id, List<Map<String, Object>>> relBodyVarsByPcg = new Map<Id, List<Map<String, Object>>>();
      for (CMLSnippet__c rbv : [
        SELECT Id, Label__c, CML__c, ParentProductComponentGroup__c
        FROM CMLSnippet__c
        WHERE Type__c = 'rel_variable' AND ParentProduct2__c = :recordId
        ORDER BY CreatedDate ASC
      ]) {
        Id pcg = rbv.ParentProductComponentGroup__c;
        if (!relBodyVarsByPcg.containsKey(pcg)) {
          relBodyVarsByPcg.put(pcg, new List<Map<String, Object>>());
        }
        String cmlVal = rbv.CML__c != null ? rbv.CML__c : '';
        String annCml = '';
        String exprPart = cmlVal;
        if (cmlVal.contains('@(')) {
          Integer nlIdx = cmlVal.indexOf('\n');
          if (nlIdx > 0) {
            annCml = cmlVal.substring(0, nlIdx).trim();
            exprPart = cmlVal.substring(nlIdx + 1).trim();
          }
        }
        Integer eqIdx = exprPart.indexOf('=');
        String expr = eqIdx > 0
          ? exprPart.substring(eqIdx + 1).trim()
          : exprPart;
        if (expr.endsWith(';'))
          expr = expr.substring(0, expr.length() - 1).trim();
        relBodyVarsByPcg.get(pcg)
          .add(
            new Map<String, Object>{
              'id' => rbv.Id,
              'name' => rbv.Label__c,
              'cml' => expr,
              'annotationCml' => annCml
            }
          );
      }

      for (Map<String, Object> node : bundleTree) {
        String ntype = (String) node.get('nodeType');
        if (ntype == 'group')
          continue;
        String pcgId = (String) node.get('pcgId');
        String childId = String.valueOf(node.get('id'));
        if (pcgId != null) {
          String relKey = pcgId + '|' + childId;
          if (relAnnotMap.containsKey(relKey)) {
            node.put('relAnnotation', relAnnotMap.get(relKey));
          }
          Id pcgIdTyped = Id.valueOf(pcgId);
          if (relBodyVarsByPcg.containsKey(pcgIdTyped)) {
            node.put('relBodyVariables', relBodyVarsByPcg.get(pcgIdTyped));
          }
        }
      }
    } else if (objectApiName == 'ProductClassification') {
      classificationId = recordId;
      classificationName = [
        SELECT Name
        FROM ProductClassification
        WHERE Id = :recordId
        LIMIT 1
      ]
      .Name;
      classificationAttributes = fetchAttributesForClassification(
        Id.valueOf(recordId)
      );

      for (CMLSnippet__c v : [
        SELECT Id, Label__c, CML__c
        FROM CMLSnippet__c
        WHERE
          Type__c = 'variable'
          AND ParentProductClassification__c = :recordId
        ORDER BY Label__c ASC
      ]) {
        variables.add(
          new Map<String, Object>{
            'id' => v.Id,
            'name' => v.Label__c,
            'cml' => v.CML__c
          }
        );
      }

      for (CMLSnippet__c ann : [
        SELECT Id, Label__c, CML__c
        FROM CMLSnippet__c
        WHERE
          Type__c = 'annotation'
          AND ParentProductClassification__c = :recordId
        ORDER BY Label__c ASC
      ]) {
        annotSnippets.add(
          new Map<String, Object>{
            'id' => ann.Id,
            'name' => ann.Label__c,
            'cml' => ann.CML__c,
            'parentId' => recordId,
            'objectApiName' => 'ProductClassification'
          }
        );
      }

      // Build relationship data: find PCGs that contain products based on this classification
      List<Product2> classProducts = [
        SELECT Id, Name
        FROM Product2
        WHERE BasedOnId = :recordId
      ];
      if (!classProducts.isEmpty()) {
        Set<Id> classProductIds = new Set<Id>();
        for (Product2 p : classProducts) {
          classProductIds.add(p.Id);
        }

        List<ProductRelatedComponent> prcs = [
          SELECT
            Id,
            ChildProductId,
            ChildProduct.Name,
            ProductComponentGroupId,
            ProductComponentGroup.Name,
            MinQuantity,
            MaxQuantity
          FROM ProductRelatedComponent
          WHERE ChildProductId IN :classProductIds
        ];

        for (ProductRelatedComponent prc : prcs) {
          bundleTree.add(
            new Map<String, Object>{
              'id' => prc.ChildProductId,
              'pcgId' => prc.ProductComponentGroupId,
              'pcgName' => prc.ProductComponentGroup.Name,
              'name' => prc.ChildProduct.Name,
              'nodeName' => prc.ChildProduct.Name,
              'nodeType' => 'product',
              'depth' => 0,
              'minQuantity' => prc.MinQuantity,
              'maxQuantity' => prc.MaxQuantity
            }
          );
        }

        // Load rel_variable snippets for this classification
        Map<Id, List<Map<String, Object>>> clsRelBodyVarsByPcg = new Map<Id, List<Map<String, Object>>>();
        for (CMLSnippet__c rbv : [
          SELECT Id, Label__c, CML__c, ParentProductComponentGroup__c
          FROM CMLSnippet__c
          WHERE
            Type__c = 'rel_variable'
            AND ParentProductClassification__c = :recordId
          ORDER BY CreatedDate ASC
        ]) {
          Id pcg = rbv.ParentProductComponentGroup__c;
          if (!clsRelBodyVarsByPcg.containsKey(pcg)) {
            clsRelBodyVarsByPcg.put(pcg, new List<Map<String, Object>>());
          }
          String cmlVal = rbv.CML__c != null ? rbv.CML__c : '';
          String annCml = '';
          String exprPart = cmlVal;
          if (cmlVal.contains('@(')) {
            Integer nlIdx = cmlVal.indexOf('\n');
            if (nlIdx > 0) {
              annCml = cmlVal.substring(0, nlIdx).trim();
              exprPart = cmlVal.substring(nlIdx + 1).trim();
            }
          }
          Integer eqIdx = exprPart.indexOf('=');
          String expr = eqIdx > 0
            ? exprPart.substring(eqIdx + 1).trim()
            : exprPart;
          if (expr.endsWith(';'))
            expr = expr.substring(0, expr.length() - 1).trim();
          clsRelBodyVarsByPcg.get(pcg)
            .add(
              new Map<String, Object>{
                'id' => rbv.Id,
                'name' => rbv.Label__c,
                'cml' => expr,
                'annotationCml' => annCml
              }
            );
        }

        // Load relAnnotation snippets for this classification
        Map<String, Map<String, Object>> clsRelAnnotMap = new Map<String, Map<String, Object>>();
        for (CMLSnippet__c rel : [
          SELECT Id, Label__c, CML__c, ParentProductComponentGroup__c
          FROM CMLSnippet__c
          WHERE
            Type__c = 'relAnnotation'
            AND ParentProductClassification__c = :recordId
        ]) {
          String relKey =
            (String) rel.ParentProductComponentGroup__c +
            '|' +
            rel.Label__c;
          clsRelAnnotMap.put(
            relKey,
            new Map<String, Object>{ 'id' => rel.Id, 'cml' => rel.CML__c }
          );
        }

        // Attach body variables and annotations to nodes
        for (Map<String, Object> node : bundleTree) {
          String pcgId = (String) node.get('pcgId');
          String childId = String.valueOf(node.get('id'));
          if (pcgId != null) {
            Id pcgIdTyped = Id.valueOf(pcgId);
            if (clsRelBodyVarsByPcg.containsKey(pcgIdTyped)) {
              node.put('relBodyVariables', clsRelBodyVarsByPcg.get(pcgIdTyped));
            }
            String relKey = pcgId + '|' + childId;
            if (clsRelAnnotMap.containsKey(relKey)) {
              node.put('relAnnotation', clsRelAnnotMap.get(relKey));
            }
          }
        }
      }
    }

    List<Map<String, Object>> parentBundles = new List<Map<String, Object>>();
    if (objectApiName == 'Product2') {
      parentBundles = fetchParentBundles(Id.valueOf(recordId));
    }

    return new Map<String, Object>{
      'productAttributes' => productAttributes,
      'classificationAttributes' => classificationAttributes,
      'classificationId' => classificationId,
      'classificationName' => classificationName,
      'bundleTree' => bundleTree,
      'variables' => variables,
      'annotationSnippets' => annotSnippets,
      'parentBundles' => parentBundles,
      'isVirtualProduct' => isVirtualProduct
    };
  }

  public static List<Map<String, String>> getAttributeDefinitions(
    String recordId,
    String objectApiName
  ) {
    Set<String> attributeNames = new Set<String>();

    if (objectApiName == 'ProductClassification') {
      List<ProductClassificationAttr> pcAttrs = [
        SELECT AttributeDefinition.DeveloperName
        FROM ProductClassificationAttr
        WHERE
          ProductClassificationId = :recordId
          AND AttributeDefinition.DeveloperName != NULL
      ];
      for (ProductClassificationAttr pcAttr : pcAttrs) {
        attributeNames.add(pcAttr.AttributeDefinition.DeveloperName);
      }
    } else if (objectApiName == 'Product2') {
      Product2 product = [
        SELECT BasedOnId
        FROM Product2
        WHERE Id = :recordId
        LIMIT 1
      ];

      if (product.BasedOnId != null) {
        List<ProductClassificationAttr> pcAttrs = [
          SELECT AttributeDefinition.DeveloperName
          FROM ProductClassificationAttr
          WHERE
            ProductClassificationId = :product.BasedOnId
            AND AttributeDefinition.DeveloperName != NULL
        ];
        for (ProductClassificationAttr pcAttr : pcAttrs) {
          attributeNames.add(pcAttr.AttributeDefinition.DeveloperName);
        }
      }

      List<ProductAttributeDefinition> padList = [
        SELECT AttributeDefinitionId, AttributeDefinition.DeveloperName
        FROM ProductAttributeDefinition
        WHERE
          Product2Id = :recordId
          AND AttributeDefinition.DeveloperName != NULL
      ];
      for (ProductAttributeDefinition pad : padList) {
        attributeNames.add(pad.AttributeDefinition.DeveloperName);
      }
    }

    List<Map<String, String>> result = new List<Map<String, String>>();
    List<String> sortedNames = new List<String>(attributeNames);
    sortedNames.sort();

    for (String attrName : sortedNames) {
      result.add(
        new Map<String, String>{
          'type' => 'Attribute',
          'value' => attrName,
          'displayName' => 'Attribute: ' + attrName,
          'color' => 'blue'
        }
      );
    }

    return result;
  }

  public static List<Map<String, String>> getProductComponentSuggestions(
    String recordId
  ) {
    List<Map<String, String>> result = new List<Map<String, String>>();

    List<ProductComponentGroup> pcgList = [
      SELECT Id, Name, MaxBundleComponents
      FROM ProductComponentGroup
      WHERE ParentProductId = :recordId
    ];

    Set<Id> pcgIds = new Set<Id>();
    for (ProductComponentGroup pcg : pcgList) {
      pcgIds.add(pcg.Id);
    }

    List<ProductRelatedComponent> prcList = [
      SELECT Id, ProductComponentGroupId
      FROM ProductRelatedComponent
      WHERE ProductComponentGroupId IN :pcgIds
    ];

    Map<Id, List<ProductRelatedComponent>> prcByPcg = new Map<Id, List<ProductRelatedComponent>>();
    for (ProductRelatedComponent prc : prcList) {
      if (!prcByPcg.containsKey(prc.ProductComponentGroupId)) {
        prcByPcg.put(
          prc.ProductComponentGroupId,
          new List<ProductRelatedComponent>()
        );
      }
      prcByPcg.get(prc.ProductComponentGroupId).add(prc);
    }

    for (ProductComponentGroup pcg : pcgList) {
      List<ProductRelatedComponent> relatedComponents = prcByPcg.get(pcg.Id);
      if (relatedComponents == null || relatedComponents.size() == 0) {
        continue;
      }

      String cleanName = CMLNameUtils.sanitizeCmlName(pcg.Name);
      result.add(
        new Map<String, String>{
          'type' => 'ProductComponentGroup',
          'value' => 'REL_ProductComponentGroup_' + pcg.Id,
          'displayName' => 'Product Component Group: ' + cleanName,
          'actualName' => cleanName,
          'color' => 'purple',
          'recordId' => pcg.Id
        }
      );
    }

    return result;
  }

  public static List<Map<String, String>> getPicklistValues(
    String recordId,
    String objectApiName,
    String attributeName
  ) {
    List<Map<String, String>> result = new List<Map<String, String>>();

    List<AttributeDefinition> attrDefs = [
      SELECT Id, PicklistId
      FROM AttributeDefinition
      WHERE DeveloperName = :attributeName
      LIMIT 1
    ];

    if (attrDefs.isEmpty() || attrDefs[0].PicklistId == null) {
      return result;
    }

    Id picklistId = attrDefs[0].PicklistId;

    List<AttributePicklistValue> picklistValues = [
      SELECT Id, Value
      FROM AttributePicklistValue
      WHERE PicklistId = :picklistId
      ORDER BY Value ASC
    ];

    for (AttributePicklistValue pv : picklistValues) {
      result.add(
        new Map<String, String>{
          'type' => 'PicklistValue',
          'value' => pv.Value,
          'displayName' => pv.Value,
          'color' => '#F59E0B'
        }
      );
    }

    return result;
  }

  public static Map<String, String> findProductRelatedComponent(
    String productComponentGroupId,
    String product2Id
  ) {
    ProductComponentGroup pcg = [
      SELECT Id, Name, MaxBundleComponents
      FROM ProductComponentGroup
      WHERE Id = :productComponentGroupId
      LIMIT 1
    ];

    List<ProductRelatedComponent> prcList = [
      SELECT
        Id,
        ProductComponentGroup.Name,
        ChildProduct.Name,
        ChildProduct.BasedOnId
      FROM ProductRelatedComponent
      WHERE
        ProductComponentGroupId = :productComponentGroupId
        AND ChildProductId = :product2Id
      LIMIT 1
    ];

    if (prcList.isEmpty()) {
      return null;
    }

    ProductRelatedComponent prc = prcList[0];
    String groupCleanName = CMLNameUtils.sanitizeCmlName(
      prc.ProductComponentGroup.Name
    );
    String productCleanName = CMLNameUtils.sanitizeCmlName(
      prc.ChildProduct.Name
    );

    Boolean useProductComponentGroup = false;

    if (pcg.MaxBundleComponents == 1) {
      List<ProductRelatedComponent> allPrcs = [
        SELECT ChildProduct.BasedOnId
        FROM ProductRelatedComponent
        WHERE ProductComponentGroupId = :productComponentGroupId
      ];

      Id firstBasedOnId = null;
      Boolean allSameBasedOn = true;
      Boolean allHaveBasedOn = true;

      for (ProductRelatedComponent p : allPrcs) {
        if (p.ChildProduct.BasedOnId == null) {
          allHaveBasedOn = false;
          break;
        }
        if (firstBasedOnId == null) {
          firstBasedOnId = p.ChildProduct.BasedOnId;
        } else if (firstBasedOnId != p.ChildProduct.BasedOnId) {
          allSameBasedOn = false;
          break;
        }
      }

      useProductComponentGroup = allSameBasedOn && allHaveBasedOn;
    }

    return new Map<String, String>{
      'prcId' => prc.Id,
      'groupId' => pcg.Id,
      'groupName' => groupCleanName,
      'productName' => productCleanName,
      'useProductComponentGroup' => String.valueOf(useProductComponentGroup)
    };
  }

  public static List<Map<String, String>> getContextualProducts(
    String contextId,
    String contextType
  ) {
    List<Map<String, String>> result = new List<Map<String, String>>();

    if (contextType == 'ProductComponentGroup') {
      List<ProductRelatedComponent> prcList = [
        SELECT Id, ChildProductId, ChildProduct.Name
        FROM ProductRelatedComponent
        WHERE ProductComponentGroupId = :contextId
      ];

      for (ProductRelatedComponent prc : prcList) {
        String cleanName = CMLNameUtils.sanitizeCmlName(prc.ChildProduct.Name);
        result.add(
          new Map<String, String>{
            'type' => 'Product',
            'value' => 'Product2_' + prc.ChildProductId,
            'displayName' => 'Product: ' + cleanName,
            'actualName' => cleanName,
            'color' => 'green',
            'recordId' => prc.ChildProductId
          }
        );
      }
    } else if (contextType == 'ProductRelatedComponent') {
      ProductRelatedComponent prc = [
        SELECT Id, ChildProductId, ChildProduct.Name
        FROM ProductRelatedComponent
        WHERE Id = :contextId
        LIMIT 1
      ];

      String cleanName = CMLNameUtils.sanitizeCmlName(prc.ChildProduct.Name);
      result.add(
        new Map<String, String>{
          'type' => 'Product',
          'value' => 'Product2_' + prc.ChildProductId,
          'displayName' => 'Product: ' + cleanName,
          'actualName' => cleanName,
          'color' => 'green',
          'recordId' => prc.ChildProductId
        }
      );
    }

    return result;
  }

  private static List<Map<String, Object>> fetchParentBundles(Id productId) {
    List<Map<String, Object>> result = new List<Map<String, Object>>();
    Set<Id> parentProductIds = new Set<Id>();

    List<ProductRelatedComponent> prcs = [
      SELECT
        ProductComponentGroup.ParentProductId,
        ProductComponentGroup.ParentProduct.Name
      FROM ProductRelatedComponent
      WHERE ChildProductId = :productId
    ];
    for (ProductRelatedComponent prc : prcs) {
      Id parentId = prc.ProductComponentGroup.ParentProductId;
      if (parentProductIds.contains(parentId))
        continue;
      parentProductIds.add(parentId);
    }

    if (parentProductIds.isEmpty())
      return result;

    // Fetch attributes for each parent
    Map<Id, List<Map<String, Object>>> parentAttrsMap = new Map<Id, List<Map<String, Object>>>();
    List<ProductAttributeDefinition> pads = [
      SELECT
        Product2Id,
        AttributeDefinition.DeveloperName,
        AttributeDefinition.DataType,
        AttributeDefinition.PicklistId
      FROM ProductAttributeDefinition
      WHERE
        Product2Id IN :parentProductIds
        AND AttributeDefinition.IsActive = TRUE
      ORDER BY AttributeDefinition.DeveloperName
    ];
    Set<Id> picklistIds = new Set<Id>();
    for (ProductAttributeDefinition pad : pads) {
      if (pad.AttributeDefinition.PicklistId != null)
        picklistIds.add(pad.AttributeDefinition.PicklistId);
    }
    Map<Id, List<String>> picklistMap = bulkFetchPicklistValues(picklistIds);
    for (ProductAttributeDefinition pad : pads) {
      if (!parentAttrsMap.containsKey(pad.Product2Id)) {
        parentAttrsMap.put(pad.Product2Id, new List<Map<String, Object>>());
      }
      Map<String, Object> attr = new Map<String, Object>{
        'name' => pad.AttributeDefinition.DeveloperName,
        'dataType' => pad.AttributeDefinition.DataType
      };
      if (
        pad.AttributeDefinition.PicklistId != null &&
        picklistMap.containsKey(pad.AttributeDefinition.PicklistId)
      ) {
        attr.put('domain', picklistMap.get(pad.AttributeDefinition.PicklistId));
      }
      parentAttrsMap.get(pad.Product2Id).add(attr);
    }

    // Fetch variables for each parent
    Map<Id, List<Map<String, Object>>> parentVarsMap = new Map<Id, List<Map<String, Object>>>();
    for (CMLSnippet__c v : [
      SELECT Id, Label__c, CML__c, ParentProduct2__c
      FROM CMLSnippet__c
      WHERE Type__c = 'variable' AND ParentProduct2__c IN :parentProductIds
      ORDER BY Label__c ASC
    ]) {
      if (!parentVarsMap.containsKey(v.ParentProduct2__c)) {
        parentVarsMap.put(v.ParentProduct2__c, new List<Map<String, Object>>());
      }
      parentVarsMap.get(v.ParentProduct2__c)
        .add(
          new Map<String, Object>{
            'id' => v.Id,
            'name' => v.Label__c,
            'cml' => v.CML__c
          }
        );
    }

    // Build result with parent names from PRC query
    for (ProductRelatedComponent prc : prcs) {
      Id parentId = prc.ProductComponentGroup.ParentProductId;
      // Avoid duplicates (already added this parent)
      Boolean alreadyAdded = false;
      for (Map<String, Object> existing : result) {
        if ((Id) existing.get('id') == parentId) {
          alreadyAdded = true;
          break;
        }
      }
      if (alreadyAdded)
        continue;

      result.add(
        new Map<String, Object>{
          'id' => parentId,
          'name' => prc.ProductComponentGroup.ParentProduct.Name,
          'attributes' => parentAttrsMap.containsKey(parentId)
            ? parentAttrsMap.get(parentId)
            : new List<Map<String, Object>>(),
          'variables' => parentVarsMap.containsKey(parentId)
            ? parentVarsMap.get(parentId)
            : new List<Map<String, Object>>()
        }
      );
    }
    return result;
  }

  private static List<Map<String, Object>> fetchAttributesForProduct(
    Id product2Id
  ) {
    List<Map<String, Object>> result = new List<Map<String, Object>>();
    List<ProductAttributeDefinition> pads = [
      SELECT
        AttributeDefinition.DeveloperName,
        AttributeDefinition.DataType,
        AttributeDefinition.PicklistId
      FROM ProductAttributeDefinition
      WHERE Product2Id = :product2Id AND AttributeDefinition.IsActive = TRUE
      ORDER BY AttributeDefinition.DeveloperName
    ];

    Set<Id> picklistIds = new Set<Id>();
    for (ProductAttributeDefinition pad : pads) {
      if (pad.AttributeDefinition.PicklistId != null)
        picklistIds.add(pad.AttributeDefinition.PicklistId);
    }
    Map<Id, List<String>> picklistMap = bulkFetchPicklistValues(picklistIds);

    for (ProductAttributeDefinition pad : pads) {
      Map<String, Object> attr = new Map<String, Object>{
        'name' => pad.AttributeDefinition.DeveloperName,
        'dataType' => pad.AttributeDefinition.DataType
      };
      if (
        pad.AttributeDefinition.PicklistId != null &&
        picklistMap.containsKey(pad.AttributeDefinition.PicklistId)
      ) {
        attr.put('domain', picklistMap.get(pad.AttributeDefinition.PicklistId));
      }
      result.add(attr);
    }
    return result;
  }

  private static List<Map<String, Object>> fetchAttributesForClassification(
    Id classificationId
  ) {
    List<Map<String, Object>> result = new List<Map<String, Object>>();
    List<ProductClassificationAttr> pcas = [
      SELECT
        AttributeDefinition.DeveloperName,
        AttributeDefinition.DataType,
        AttributeDefinition.PicklistId
      FROM ProductClassificationAttr
      WHERE
        ProductClassificationId = :classificationId
        AND AttributeDefinition.IsActive = TRUE
      ORDER BY AttributeDefinition.DeveloperName
    ];

    Set<Id> picklistIds = new Set<Id>();
    for (ProductClassificationAttr pca : pcas) {
      if (pca.AttributeDefinition.PicklistId != null)
        picklistIds.add(pca.AttributeDefinition.PicklistId);
    }
    Map<Id, List<String>> picklistMap = bulkFetchPicklistValues(picklistIds);

    for (ProductClassificationAttr pca : pcas) {
      Map<String, Object> attr = new Map<String, Object>{
        'name' => pca.AttributeDefinition.DeveloperName,
        'dataType' => pca.AttributeDefinition.DataType
      };
      if (
        pca.AttributeDefinition.PicklistId != null &&
        picklistMap.containsKey(pca.AttributeDefinition.PicklistId)
      ) {
        attr.put('domain', picklistMap.get(pca.AttributeDefinition.PicklistId));
      }
      result.add(attr);
    }
    return result;
  }

  private static Map<Id, List<Map<String, Object>>> fetchAttributesForClassifications(
    Set<Id> classificationIds
  ) {
    Map<Id, List<Map<String, Object>>> result = new Map<Id, List<Map<String, Object>>>();
    if (classificationIds.isEmpty())
      return result;

    List<ProductClassificationAttr> pcas = [
      SELECT
        ProductClassificationId,
        AttributeDefinition.DeveloperName,
        AttributeDefinition.DataType,
        AttributeDefinition.PicklistId
      FROM ProductClassificationAttr
      WHERE
        ProductClassificationId IN :classificationIds
        AND AttributeDefinition.IsActive = TRUE
      ORDER BY ProductClassificationId, AttributeDefinition.DeveloperName
    ];

    Set<Id> picklistIds = new Set<Id>();
    for (ProductClassificationAttr pca : pcas) {
      if (pca.AttributeDefinition.PicklistId != null)
        picklistIds.add(pca.AttributeDefinition.PicklistId);
    }
    Map<Id, List<String>> picklistMap = bulkFetchPicklistValues(picklistIds);

    for (ProductClassificationAttr pca : pcas) {
      if (!result.containsKey(pca.ProductClassificationId)) {
        result.put(
          pca.ProductClassificationId,
          new List<Map<String, Object>>()
        );
      }
      Map<String, Object> attr = new Map<String, Object>{
        'name' => pca.AttributeDefinition.DeveloperName,
        'dataType' => pca.AttributeDefinition.DataType
      };
      if (
        pca.AttributeDefinition.PicklistId != null &&
        picklistMap.containsKey(pca.AttributeDefinition.PicklistId)
      ) {
        attr.put('domain', picklistMap.get(pca.AttributeDefinition.PicklistId));
      }
      result.get(pca.ProductClassificationId).add(attr);
    }
    return result;
  }

  private static Map<Id, List<String>> bulkFetchPicklistValues(
    Set<Id> picklistIds
  ) {
    Map<Id, List<String>> result = new Map<Id, List<String>>();
    if (picklistIds.isEmpty())
      return result;
    for (AttributePicklistValue apv : [
      SELECT Name, PicklistId
      FROM AttributePicklistValue
      WHERE PicklistId IN :picklistIds
      ORDER BY PicklistId, Sequence ASC
    ]) {
      if (!result.containsKey(apv.PicklistId))
        result.put(apv.PicklistId, new List<String>());
      result.get(apv.PicklistId).add(apv.Name);
    }
    return result;
  }

  // Flat Mode: No groups, direct relations, sequential depths
  private static void buildBundleTreeFlat(
    Id parentProductId,
    Integer depth,
    List<Map<String, Object>> tree,
    Set<Id> visited
  ) {
    if (visited.contains(parentProductId))
      return;
    visited.add(parentProductId);

    List<ProductComponentGroup> pcgs = [
      SELECT Id, Name, MaxBundleComponents, MinBundleComponents
      FROM ProductComponentGroup
      WHERE ParentProductId = :parentProductId
      ORDER BY Name
    ];

    Set<Id> pcgIds = new Set<Id>();
    for (ProductComponentGroup pcg : pcgs)
      pcgIds.add(pcg.Id);
    if (pcgIds.isEmpty())
      return;

    List<ProductRelatedComponent> prcs = [
      SELECT
        Id,
        ProductComponentGroupId,
        ChildProductId,
        ChildProduct.Name,
        ChildProduct.BasedOnId,
        ChildProductClassificationId,
        IsComponentRequired,
        MinQuantity,
        MaxQuantity,
        Quantity,
        IsDefaultComponent
      FROM ProductRelatedComponent
      WHERE ProductComponentGroupId IN :pcgIds
      ORDER BY ChildProduct.Name
    ];

    List<ProductRelatedComponent> productPrcs = new List<ProductRelatedComponent>();
    List<ProductRelatedComponent> classificationPrcs = new List<ProductRelatedComponent>();
    for (ProductRelatedComponent prc : prcs) {
      if (prc.ChildProductId != null) {
        productPrcs.add(prc);
      } else if (prc.ChildProductClassificationId != null) {
        classificationPrcs.add(prc);
      }
    }

    Set<Id> childProductIds = new Set<Id>();
    for (ProductRelatedComponent prc : productPrcs) {
      childProductIds.add(prc.ChildProductId);
    }

    Set<Id> classificationPrcClassIds = new Set<Id>();
    for (ProductRelatedComponent prc : classificationPrcs) {
      classificationPrcClassIds.add(prc.ChildProductClassificationId);
    }
    Map<Id, String> classificationNameMap = new Map<Id, String>();
    Map<Id, List<Product2>> classificationPrcProductsMap = new Map<Id, List<Product2>>();
    if (!classificationPrcClassIds.isEmpty()) {
      for (ProductClassification pc : [
        SELECT Id, Name
        FROM ProductClassification
        WHERE Id IN :classificationPrcClassIds
      ]) {
        classificationNameMap.put(pc.Id, pc.Name);
      }

      // Pre-fetch all products for classification PRCs in one bulk query
      for (Product2 prod : [
        SELECT Id, Name, BasedOnId
        FROM Product2
        WHERE BasedOnId IN :classificationPrcClassIds AND IsActive = TRUE
        ORDER BY Name
      ]) {
        childProductIds.add(prod.Id);
        if (!classificationPrcProductsMap.containsKey(prod.BasedOnId)) {
          classificationPrcProductsMap.put(
            prod.BasedOnId,
            new List<Product2>()
          );
        }
        classificationPrcProductsMap.get(prod.BasedOnId).add(prod);
      }
    }

    Map<Id, List<Map<String, Object>>> childAttrMap = new Map<Id, List<Map<String, Object>>>();
    if (!childProductIds.isEmpty()) {
      List<ProductAttributeDefinition> pads = [
        SELECT
          Product2Id,
          AttributeDefinition.DeveloperName,
          AttributeDefinition.DataType,
          AttributeDefinition.PicklistId
        FROM ProductAttributeDefinition
        WHERE
          Product2Id IN :childProductIds
          AND AttributeDefinition.IsActive = TRUE
        ORDER BY Product2Id, AttributeDefinition.DeveloperName
      ];

      Set<Id> picklistIds = new Set<Id>();
      for (ProductAttributeDefinition pad : pads) {
        if (pad.AttributeDefinition.PicklistId != null)
          picklistIds.add(pad.AttributeDefinition.PicklistId);
      }
      Map<Id, List<String>> picklistMap = bulkFetchPicklistValues(picklistIds);

      for (ProductAttributeDefinition pad : pads) {
        if (!childAttrMap.containsKey(pad.Product2Id)) {
          childAttrMap.put(pad.Product2Id, new List<Map<String, Object>>());
        }
        Map<String, Object> attr = new Map<String, Object>{
          'name' => pad.AttributeDefinition.DeveloperName,
          'dataType' => pad.AttributeDefinition.DataType
        };
        if (
          pad.AttributeDefinition.PicklistId != null &&
          picklistMap.containsKey(pad.AttributeDefinition.PicklistId)
        ) {
          attr.put(
            'domain',
            picklistMap.get(pad.AttributeDefinition.PicklistId)
          );
        }
        childAttrMap.get(pad.Product2Id).add(attr);
      }
    }

    Map<Id, Id> childToClassification = new Map<Id, Id>();
    Set<Id> classificationIds = new Set<Id>(classificationPrcClassIds);
    for (ProductRelatedComponent prc : productPrcs) {
      if (prc.ChildProduct.BasedOnId != null) {
        childToClassification.put(
          prc.ChildProductId,
          prc.ChildProduct.BasedOnId
        );
        classificationIds.add(prc.ChildProduct.BasedOnId);
      }
    }
    Map<Id, List<Map<String, Object>>> classAttrMap = fetchAttributesForClassifications(
      classificationIds
    );

    // Bulk query classification names for product BasedOnId classifications not already in classificationNameMap
    Set<Id> additionalClassIds = new Set<Id>(classificationIds);
    additionalClassIds.removeAll(classificationPrcClassIds);
    if (!additionalClassIds.isEmpty()) {
      for (ProductClassification pc : [
        SELECT Id, Name
        FROM ProductClassification
        WHERE Id IN :additionalClassIds
      ]) {
        classificationNameMap.put(pc.Id, pc.Name);
      }
    }

    Set<Id> bundleChildIds = new Set<Id>();
    if (!childProductIds.isEmpty()) {
      for (ProductComponentGroup childPcg : [
        SELECT ParentProductId
        FROM ProductComponentGroup
        WHERE ParentProductId IN :childProductIds
      ]) {
        bundleChildIds.add(childPcg.ParentProductId);
      }
    }

    Map<Id, List<ProductRelatedComponent>> productPrcsByPcg = new Map<Id, List<ProductRelatedComponent>>();
    for (ProductRelatedComponent prc : productPrcs) {
      if (!productPrcsByPcg.containsKey(prc.ProductComponentGroupId)) {
        productPrcsByPcg.put(
          prc.ProductComponentGroupId,
          new List<ProductRelatedComponent>()
        );
      }
      productPrcsByPcg.get(prc.ProductComponentGroupId).add(prc);
    }
    Map<Id, List<ProductRelatedComponent>> classificationPrcsByPcg = new Map<Id, List<ProductRelatedComponent>>();
    for (ProductRelatedComponent prc : classificationPrcs) {
      if (!classificationPrcsByPcg.containsKey(prc.ProductComponentGroupId)) {
        classificationPrcsByPcg.put(
          prc.ProductComponentGroupId,
          new List<ProductRelatedComponent>()
        );
      }
      classificationPrcsByPcg.get(prc.ProductComponentGroupId).add(prc);
    }

    for (ProductComponentGroup pcg : pcgs) {
      // Flat Mode: Skip group nodes entirely

      List<ProductRelatedComponent> groupProductPrcs = productPrcsByPcg.get(
        pcg.Id
      );

      // Check if this PCG qualifies for classification polymorphic relation
      Boolean qualifiesForClassification = false;
      Id commonClassificationId = null;
      String classificationName = null;
      Set<Id> handledClassificationIds = new Set<Id>(); // Track classifications already processed

      if (
        pcg.MaxBundleComponents == 1 &&
        groupProductPrcs != null &&
        groupProductPrcs.size() > 0
      ) {
        Set<Id> qualificationClassIds = new Set<Id>();
        Boolean allHaveBasedOn = true;

        for (ProductRelatedComponent prc : groupProductPrcs) {
          if (prc.ChildProduct == null || prc.ChildProduct.BasedOnId == null) {
            allHaveBasedOn = false;
            break;
          }
          qualificationClassIds.add(prc.ChildProduct.BasedOnId);
        }

        if (allHaveBasedOn && qualificationClassIds.size() == 1) {
          qualifiesForClassification = true;
          commonClassificationId = new List<Id>(qualificationClassIds)[0];
          handledClassificationIds.add(commonClassificationId); // Mark as handled
          // Use pre-fetched classification name (no SOQL in loop)
          classificationName = classificationNameMap.get(
            commonClassificationId
          );
        }
      }

      if (qualifiesForClassification && classificationName != null) {
        // Create classification-relation node
        String relationName =
          CMLNameUtils.sanitizeCmlName(classificationName) + 's'; // Pluralized

        // Fetch classification-level attributes
        List<Map<String, Object>> classificationAttrs = classAttrMap.containsKey(
            commonClassificationId
          )
          ? new List<Map<String, Object>>(
              classAttrMap.get(commonClassificationId)
            )
          : new List<Map<String, Object>>();

        // Collect all child product types with their attributes
        List<Map<String, Object>> childProductTypes = new List<Map<String, Object>>();
        for (ProductRelatedComponent prc : groupProductPrcs) {
          // Get product-specific attributes
          List<Map<String, Object>> productAttrs = childAttrMap.containsKey(
              prc.ChildProductId
            )
            ? new List<Map<String, Object>>(
                childAttrMap.get(prc.ChildProductId)
              )
            : new List<Map<String, Object>>();

          // Merge with classification attributes (product-specific takes precedence)
          List<Map<String, Object>> mergedAttrs = new List<Map<String, Object>>(
            productAttrs
          );
          Set<String> productAttrNames = new Set<String>();
          for (Map<String, Object> a : productAttrs) {
            productAttrNames.add((String) a.get('name'));
          }
          for (Map<String, Object> ca : classificationAttrs) {
            if (!productAttrNames.contains((String) ca.get('name'))) {
              mergedAttrs.add(ca);
            }
          }

          childProductTypes.add(
            new Map<String, Object>{
              'id' => prc.ChildProductId,
              'name' => prc.ChildProduct.Name,
              'typeName' => CMLNameUtils.toPascalCase(prc.ChildProduct.Name),
              'attributes' => mergedAttrs
            }
          );
        }

        tree.add(
          new Map<String, Object>{
            'id' => pcg.Id,
            'pcgId' => pcg.Id,
            'pcgName' => pcg.Name,
            'name' => relationName,
            'nodeName' => relationName,
            'nodeType' => 'classification-relation',
            'isQualifiedClassificationRelation' => true,
            'isPolymorphicQualification' => true,
            'classificationId' => commonClassificationId,
            'classificationName' => CMLNameUtils.toPascalCase(
              classificationName
            ),
            'depth' => depth,
            'minQuantity' => pcg.MinBundleComponents,
            'maxQuantity' => pcg.MaxBundleComponents,
            'attributes' => classificationAttrs,
            'childProductTypes' => childProductTypes
          }
        );
      } else if (groupProductPrcs != null) {
        for (ProductRelatedComponent prc : groupProductPrcs) {
          Boolean isBundle = bundleChildIds.contains(prc.ChildProductId);
          List<Map<String, Object>> attrs = childAttrMap.containsKey(
              prc.ChildProductId
            )
            ? new List<Map<String, Object>>(
                childAttrMap.get(prc.ChildProductId)
              )
            : new List<Map<String, Object>>();

          Id classId = childToClassification.get(prc.ChildProductId);
          if (classId != null && classAttrMap.containsKey(classId)) {
            Set<String> ownAttrNames = new Set<String>();
            for (Map<String, Object> a : attrs)
              ownAttrNames.add((String) a.get('name'));
            for (Map<String, Object> ca : classAttrMap.get(classId)) {
              if (!ownAttrNames.contains((String) ca.get('name'))) {
                attrs.add(ca);
              }
            }
          }

          tree.add(
            new Map<String, Object>{
              'id' => prc.ChildProductId,
              'pcgId' => pcg.Id,
              'pcgName' => pcg.Name,
              'prcId' => prc.Id,
              'depth' => depth,
              'nodeType' => isBundle ? 'bundle' : 'product',
              'name' => CMLNameUtils.sanitizeCmlName(prc.ChildProduct.Name),
              'attributes' => attrs,
              'classificationName' => classId != null
                ? prc.ChildProduct.BasedOnId
                : null,
              'isRequired' => prc.IsComponentRequired == true,
              'minQuantity' => prc.MinQuantity,
              'maxQuantity' => prc.MaxQuantity,
              'quantity' => prc.Quantity,
              'isDefaultComponent' => prc.IsDefaultComponent == true
            }
          );

          if (isBundle) {
            buildBundleTreeFlat(prc.ChildProductId, depth + 1, tree, visited);
          }
        }
      }

      List<ProductRelatedComponent> groupClassPrcs = classificationPrcsByPcg.get(
        pcg.Id
      );
      if (groupClassPrcs != null) {
        for (ProductRelatedComponent prc : groupClassPrcs) {
          Id classificationId = prc.ChildProductClassificationId;

          // Skip if this classification was already handled by polymorphic qualification
          if (handledClassificationIds.contains(classificationId)) {
            continue;
          }

          String className = classificationNameMap.get(classificationId);
          if (className == null)
            continue;

          // Use pre-fetched products map (no SOQL in loop)
          List<Product2> classificationProducts = classificationPrcProductsMap.containsKey(
              classificationId
            )
            ? classificationPrcProductsMap.get(classificationId)
            : new List<Product2>();

          List<Map<String, Object>> classAttrs = classAttrMap.containsKey(
              classificationId
            )
            ? new List<Map<String, Object>>(classAttrMap.get(classificationId))
            : new List<Map<String, Object>>();

          // Build childProductTypes for the classification-relation node.
          // Each subtype carries its own attributes merged with classification attrs.
          List<Map<String, Object>> childProductTypes = new List<Map<String, Object>>();
          for (Product2 prod : classificationProducts) {
            List<Map<String, Object>> productAttrs = childAttrMap.containsKey(
                prod.Id
              )
              ? new List<Map<String, Object>>(childAttrMap.get(prod.Id))
              : new List<Map<String, Object>>();
            List<Map<String, Object>> mergedAttrs = new List<Map<String, Object>>(
              productAttrs
            );
            Set<String> productAttrNames = new Set<String>();
            for (Map<String, Object> a : productAttrs) {
              productAttrNames.add((String) a.get('name'));
            }
            for (Map<String, Object> ca : classAttrs) {
              if (!productAttrNames.contains((String) ca.get('name'))) {
                mergedAttrs.add(ca);
              }
            }
            childProductTypes.add(
              new Map<String, Object>{
                'id' => prod.Id,
                'name' => CMLNameUtils.sanitizeCmlName(prod.Name),
                'typeName' => CMLNameUtils.toPascalCase(prod.Name),
                'attributes' => mergedAttrs
              }
            );
          }

          // Single classification-relation node: software[Software] → software[Quip], etc.
          // Frontend uses nodeType='classification-relation' to build the polymorphic dropdown.
          tree.add(
            new Map<String, Object>{
              'id' => pcg.Id +
              '_' +
              classificationId,
              'pcgId' => pcg.Id,
              'pcgName' => pcg.Name,
              'prcId' => prc.Id,
              'nodeName' => CMLNameUtils.sanitizeCmlName(className),
              'name' => CMLNameUtils.sanitizeCmlName(className),
              'nodeType' => 'classification-relation',
              'isQualifiedClassificationRelation' => true,
              'classificationId' => classificationId,
              'classificationName' => CMLNameUtils.toPascalCase(className),
              'depth' => depth,
              'minQuantity' => prc.MinQuantity,
              'maxQuantity' => prc.MaxQuantity,
              'attributes' => classAttrs,
              'childProductTypes' => childProductTypes
            }
          );
        }
      }
    }
  }
}
