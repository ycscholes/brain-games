import { useState } from "react";
import { Image, ScrollView, Text, View } from "@tarojs/components";
import { getPetGardenUrl } from "../../../config/remoteAssets";
import type { FoodItem, PetData } from "../../../domain/pet/types";
import type { PetSpriteMood } from "../../../domain/pet/sprite";
import PetSprite from "./PetSprite";
import PetFoodPanel from "./PetFoodPanel";

export interface PetFeedBurst {
  id: number;
  food: FoodItem;
  hunger: number;
}

export interface PetOverviewPanelProps {
  pets: PetData[];
  orderedPets: PetData[];
  activePet: PetData | null;
  activePetId: string | undefined;

  balance: number;
  hungerPercent: number;
  statusText: string;
  activePetLine: string;
  feedbackKind: string;
  petMotion: PetSpriteMood;
  feedBurst: PetFeedBurst | null;
  foodItems: FoodItem[];
  showPetPickerDialog: boolean;
  getStatusText: (pet: PetData) => string;
  onOpenPetPicker: () => void;
  onOpenAdoption: () => void;
  onClosePetPicker: () => void;
  onSelectPet: (petId: string) => void;
  onDeleteCustomPet: (pet: PetData) => void;
  onCuddle: () => void;
  onFeed: (food: FoodItem) => void;
}

export default function PetOverviewPanel({
  pets,
  orderedPets,
  activePet,
  activePetId,

  balance,
  hungerPercent,
  statusText,
  activePetLine,
  feedbackKind,
  petMotion,
  feedBurst,
  foodItems,
  showPetPickerDialog,
  getStatusText,
  onOpenPetPicker,
  onOpenAdoption,
  onClosePetPicker,
  onSelectPet,
  onDeleteCustomPet,
  onCuddle,
  onFeed,
}: PetOverviewPanelProps) {
  const [failed, setFailed] = useState(false);
  const garden = getPetGardenUrl();
  const canFeed = Boolean(activePet && activePet.status !== "dead");

  return (
    <>
      <View className="pet-stage">
        {garden && !failed && (
          <Image
            className="garden"
            src={garden}
            mode="aspectFill"
            onError={() => setFailed(true)}
          />
        )}
        <View className="stage-hud">
          <View className="stage-hud-panel">
            <View className="pet-hud-main">
              <View className="pet-identity" onClick={() => pets.length > 0 && onOpenPetPicker()}>
                <Text className="pet-name-text">{activePet?.name || "空的小院"}</Text>
                {activePet?.assetRef?.kind === "custom" && <Text>AI 生成</Text>}
              </View>
              {activePet && (
                <Text className={`pet-state-text pet-state-${activePet.status}`}>{statusText}</Text>
              )}
              <Text className="resource-pill">积分 {balance}</Text>
            </View>
            {canFeed && (
              <View className="mini-hunger">
                <Text>饱食</Text>
                <View className="mini-hunger-track">
                  <View className="mini-hunger-fill" style={{ width: `${hungerPercent}%` }} />
                </View>
                <Text>{Math.round(hungerPercent)}%</Text>
              </View>
            )}
          </View>
        </View>

        <View className="stage-pet-zone" onClick={canFeed ? onCuddle : undefined}>
          <View className={`stage-speech speech-${feedbackKind}`}>
            <Text className="stage-speech-text">
              {feedBurst && canFeed && feedbackKind === "feed"
                ? `饱食 ${Math.round(feedBurst.hunger)}% · −${feedBurst.food.cost}分`
                : activePetLine}
            </Text>
          </View>

          {activePet ? (
            <PetSprite
              skin={activePet.skin}
              assetRef={activePet.assetRef}
              size="xl"
              status={activePet.status}
              mood={petMotion}
              selected
              className="stage-pet-sprite"
            />
          ) : null}
        </View>

        <View className="stage-controls">
          {canFeed ? (
            <PetFoodPanel pet={activePet} foods={foodItems} balance={balance} onFeed={onFeed} />
          ) : null}

          <View className="stage-actions">
            {canFeed ? (
              <View className="stage-button action-cuddle" onClick={canFeed ? onCuddle : undefined}>
                <Text className="stage-button-text">抚摸</Text>
              </View>
            ) : null}
            {pets.length > 0 ? (
              <View className="stage-button action-pick" onClick={onOpenPetPicker}>
                <Text className="stage-button-text">换伙伴</Text>
              </View>
            ) : null}
            <View className="stage-button adopt-button" onClick={onOpenAdoption}>
              <Text className="stage-button-text">领养</Text>
            </View>
          </View>
        </View>
      </View>

      {showPetPickerDialog ? (
        <View className="dialog-layer">
          <View className="dialog-backdrop" onClick={onClosePetPicker} />
          <View className="game-dialog picker-dialog">
            <View className="dialog-header">
              <View>
                <Text className="dialog-title">选择伙伴</Text>
                <Text className="dialog-subtitle">让谁来到小院中央？</Text>
              </View>
              <View className="dialog-close" onClick={onClosePetPicker}>
                <Text className="dialog-close-text">×</Text>
              </View>
            </View>

            <ScrollView className="pet-picker-list" scrollY enhanced showScrollbar={false}>
              {orderedPets.map((pet) => (
                <View
                  key={pet.id}
                  className={`pet-picker-item ${activePetId === pet.id ? "pet-picker-item-active" : ""} ${pet.status === "dead" ? "pet-picker-item-dead" : ""}`}
                  onClick={() => onSelectPet(pet.id)}
                >
                  <View className="pet-picker-avatar">
                    <PetSprite
                      skin={pet.skin}
                      assetRef={pet.assetRef}
                      size="sm"
                      status={pet.status}
                      selected={activePetId === pet.id}
                    />
                  </View>
                  <View className="pet-picker-copy">
                    <Text className="pet-picker-name">{pet.name}</Text>
                    <Text className="pet-picker-status">
                      {getStatusText(pet)}
                      {pet.assetRef?.kind === "custom" ? " · AI 生成" : ""}
                    </Text>
                  </View>
                  {activePetId === pet.id ? <Text className="pet-picker-current">当前</Text> : null}
                  {pet.assetRef?.kind === "custom" ? (
                    <View
                      className="pet-picker-delete"
                      onClick={(event) => {
                        event.stopPropagation();
                        void onDeleteCustomPet(pet);
                      }}
                    >
                      <Text>删除</Text>
                    </View>
                  ) : null}
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      ) : null}
    </>
  );
}
