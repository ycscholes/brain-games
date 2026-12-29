import { useCallback, useEffect, useRef, useState } from "react";
import { Image, Text, View } from "@tarojs/components";
import { resolveCachedFoodIconUrl, resolveFoodIconUrl } from "../../../config/remoteAssets";
import { foodDisplay } from "../petFoodDisplay";
import { MAX_HUNGER, type FoodItem, type PetData } from "../../../domain/pet/types";

export interface PetFoodPanelProps {
  pet: PetData | null;
  foods: FoodItem[];
  balance: number;
  onFeed: (food: FoodItem) => void;
}

export function FoodIcon({ food }: { food: FoodItem }) {
  const [iconUrl, setIconUrl] = useState(() => resolveCachedFoodIconUrl(food.imageId));
  const [imageFailed, setImageFailed] = useState(false);
  const hasRetriedRef = useRef(false);

  useEffect(() => {
    let isCurrent = true;
    hasRetriedRef.current = false;
    setImageFailed(false);
    setIconUrl(resolveCachedFoodIconUrl(food.imageId));

    void resolveFoodIconUrl(food.imageId)
      .then((url) => {
        if (isCurrent) {
          setIconUrl(url);
        }
      })
      .catch(() => {
        if (isCurrent) {
          setImageFailed(true);
        }
      });

    return () => {
      isCurrent = false;
    };
  }, [food.imageId]);

  const handleImageError = useCallback(() => {
    if (hasRetriedRef.current) {
      setImageFailed(true);
      return;
    }

    hasRetriedRef.current = true;

    void resolveFoodIconUrl(food.imageId, { forceRefresh: true, failedUrl: iconUrl })
      .then((url) => {
        if (url && url !== iconUrl) {
          setImageFailed(false);
          setIconUrl(url);
          return;
        }

        setImageFailed(true);
      })
      .catch(() => {
        setImageFailed(true);
      });
  }, [food.imageId, iconUrl]);

  if (iconUrl && !imageFailed) {
    return (
      <Image className="food-image" src={iconUrl} mode="aspectFit" onError={handleImageError} />
    );
  }

  return <View className="food-image-placeholder" />;
}

export default function PetFoodPanel({ pet, foods, balance, onFeed }: PetFoodPanelProps) {
  if (!pet || pet.status === "dead") {
    return null;
  }

  return (
    <View>
      <View className="food-title">
        <Text>喂食</Text>
        <Text className="food-hint">
          {pet.hunger >= MAX_HUNGER ? "已吃饱，继续喂食仍扣分" : "花费积分 · 增加饱食"}
        </Text>
      </View>
      <View className="food-dock">
        {foods.map((food) => {
          const { gain, shortfall } = foodDisplay(food, pet.hunger, balance);
          return (
            <View
              key={food.id}
              className={`food-button ${shortfall ? "shortfall" : ""}`}
              onClick={() => onFeed(food)}
            >
              <FoodIcon food={food} />
              <Text>{food.name}</Text>
              <Text className="food-button-cost">
                {food.cost}分 ·{" "}
                <Text className="food-gain">{shortfall ? `差${shortfall}分` : `+${gain}`}</Text>
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}
